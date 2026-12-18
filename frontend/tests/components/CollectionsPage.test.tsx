import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthContext } from '../../src/authContextValue'
import type { AuthContextValue } from '../../src/authContextValue'
import CollectionsPage from '../../src/components/CollectionsPage'
import type { CollectionsPageProps } from '../../src/components/CollectionsPage'
import { ApiError, fetchCollection, fetchCollections, fetchCollectionsGraph } from '../../src/api'
import { DEFAULT_COLLECTION_FILTERS } from '../../src/useCollectionsData'
import type { User } from '../../src/types'
import {
  makeApiCollection,
  makeApiCollectionSummary,
  makeCategory,
  makeCollection,
  makeCollectionSummary,
  makeImage,
} from '../helpers/fixtures'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchCollection: vi.fn(),
    fetchCollections: vi.fn(),
    fetchCollectionsGraph: vi.fn(),
    fetchImage: vi.fn(),
    fetchUsersPaged: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  }
})
const fetchCollectionsMock = vi.mocked(fetchCollections)
const fetchCollectionMock = vi.mocked(fetchCollection)
const fetchCollectionsGraphMock = vi.mocked(fetchCollectionsGraph)

// Sequence and synchronized details mount the real OpenSeadragon viewer,
// which jsdom cannot run; stub both components and record their props so
// page wiring is assertable.
const sequenceViewerProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/components/SequenceCollectionViewer', () => ({
  default: (props: Record<string, unknown>) => {
    sequenceViewerProps.current = props
    return <div data-testid="sequence-collection-viewer" />
  },
}))
const synchronizedViewerProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/components/SynchronizedCollectionViewer', () => ({
  default: (props: Record<string, unknown>) => {
    synchronizedViewerProps.current = props
    return <div data-testid="synchronized-collection-viewer" />
  },
}))

// The Manage dialog is stubbed the same way — its own test file covers the
// grid/DnD behaviour; here we only need the page wiring (#1566).
const manageDialogProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/components/CollectionManageDialog', () => ({
  default: (props: Record<string, unknown>) => {
    manageDialogProps.current = props
    return props.open ? <div data-testid="collection-manage" /> : null
  },
}))

// The canvas graph (d3 + canvas 2D) cannot run under jsdom; stub it and
// render the overlay so the order toggle stays exercisable (#1629).
const collectionsGraphProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/collectionsGraph/CollectionsGraph', () => ({
  default: (props: Record<string, unknown>) => {
    collectionsGraphProps.current = props
    return <div data-testid="collections-graph">{props.overlay as React.ReactNode}</div>
  },
}))

// The Graph View dialog mounts the canvas graph — stub it like above (#1630).
const collectionGraphDialogProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/components/CollectionGraphDialog', () => ({
  default: (props: Record<string, unknown>) => {
    collectionGraphDialogProps.current = props
    return props.open ? <div data-testid="collection-graph-dialog" /> : null
  },
}))

const ADMIN: User = {
  id: 1,
  name: 'Admin',
  email: 'admin@example.com',
  role: 'admin',
  active: true,
  program_ids: [],
  program_names: [],
  group_ids: [],
  group_names: [],
}

const STUDENT: User = { ...ADMIN, id: 2, name: 'Student', role: 'student' }
const INSTRUCTOR: User = { ...ADMIN, id: 3, name: 'Instructor', role: 'instructor' }
const STAFF: User = { ...ADMIN, id: 4, name: 'Staff', role: 'staff' }

function makeAuth(user: User): AuthContextValue {
  return {
    currentUser: user,
    users: [],
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    addUser: vi.fn(),
    deleteUser: vi.fn(),
    refreshUsers: vi.fn(),
    canManageUsers: user.role === 'admin',
    canEditContent: user.role === 'admin' || user.role === 'instructor',
    canViewPeople: user.role !== 'student',
    oidcError: null,
    clearOidcError: vi.fn(),
  } as unknown as AuthContextValue
}

function makeProps(overrides: Partial<CollectionsPageProps> = {}): CollectionsPageProps {
  return {
    currentUser: ADMIN,
    programs: [],
    groups: [],
    collections: [],
    loading: false,
    error: null,
    filters: DEFAULT_COLLECTION_FILTERS,
    onFiltersChange: vi.fn(),
    ownerOptions: [],
    total: 0,
    sort: { key: 'updated', direction: 'desc' },
    onSortChange: vi.fn(),
    page: 0,
    onPageChange: vi.fn(),
    pageSize: 25,
    onPageSizeChange: vi.fn(),
    listMode: 'full',
    selectedCollectionId: null,
    detail: null,
    detailLoading: false,
    detailError: null,
    onOpenCollection: vi.fn(),
    onCloseCollection: vi.fn(),
    onOpenImage: vi.fn(),
    selectedCollectionItemId: null,
    onSelectCollectionItem: vi.fn(),
    onReorderImages: vi.fn().mockResolvedValue(undefined),
    onCollectionImageRenewed: vi.fn(),
    onViewerError: vi.fn(),
    onSaveViewport: vi.fn().mockResolvedValue(undefined),
    loadCollection: vi.fn().mockResolvedValue(makeCollection()),
    onCreate: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(makeCollection()),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onSaveOwners: vi.fn().mockResolvedValue(undefined),
    onTransfer: vi.fn().mockResolvedValue(undefined),
    categories: [],
    onNavigateCategory: vi.fn(),
    onToggleHidden: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

function renderPage(overrides: Partial<CollectionsPageProps> = {}) {
  const props = makeProps(overrides)
  const utils = render(
    <AuthContext.Provider value={makeAuth(props.currentUser ?? ADMIN)}>
      <CollectionsPage {...props} />
    </AuthContext.Provider>,
  )
  return { ...utils, props }
}

describe('CollectionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    fetchCollectionsMock.mockResolvedValue([])
    fetchCollectionsGraphMock.mockResolvedValue({
      order: 1,
      collections: [],
      images: [],
      categories: [],
    })
    sequenceViewerProps.current = null
    synchronizedViewerProps.current = null
    manageDialogProps.current = null
    collectionsGraphProps.current = null
    collectionGraphDialogProps.current = null
  })

  describe('list states', () => {
    it('shows a spinner while loading an empty list', () => {
      renderPage({ loading: true })
      expect(screen.getByRole('progressbar')).toBeInTheDocument()
      expect(screen.queryByTestId('collections-empty')).not.toBeInTheDocument()
    })

    it('keeps New collection available when only the page type is at cap', async () => {
      const user = userEvent.setup()
      const collections = Array.from({ length: 10 }, (_, i) =>
        makeCollectionSummary({
          id: i + 1,
          type: 'sequence',
          owners: [{ kind: 'user', userId: STUDENT.id, name: STUDENT.name }],
        }),
      )
      fetchCollectionsMock.mockResolvedValue(
        collections.map((collection) =>
          makeApiCollectionSummary({
            id: collection.id,
            type: collection.type,
            owners: [{ user_id: STUDENT.id, name: STUDENT.name }],
          }),
        ),
      )
      renderPage({
        currentUser: STUDENT,
        collections,
        filters: { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence' },
      })
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledWith({ mine: true }))
      const button = screen.getByRole('button', { name: 'New collection' })
      expect(button).toBeEnabled()
      await user.click(button)
      expect(await screen.findByText('New Collection')).toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('radio', { name: /Sequence/ })).toBeDisabled())
      expect(screen.getByRole('radio', { name: /Synchronized/ })).toBeChecked()
    })

    it('disables New collection when both student type caps are reached', async () => {
      const user = userEvent.setup()
      const sequenceRows = Array.from({ length: 10 }, (_, i) =>
        makeApiCollectionSummary({
          id: i + 1,
          type: 'sequence',
          owners: [{ user_id: STUDENT.id, name: STUDENT.name }],
        }),
      )
      const synchronizedRows = Array.from({ length: 10 }, (_, i) =>
        makeApiCollectionSummary({
          id: i + 11,
          type: 'synchronized',
          owners: [{ user_id: STUDENT.id, name: STUDENT.name }],
        }),
      )
      fetchCollectionsMock.mockResolvedValue([...sequenceRows, ...synchronizedRows])
      renderPage({
        currentUser: STUDENT,
        collections: sequenceRows.map((row) =>
          makeCollectionSummary({
            id: row.id,
            type: row.type,
            owners: [{ kind: 'user', userId: STUDENT.id, name: STUDENT.name }],
          }),
        ),
      })
      const button = screen.getByRole('button', { name: 'New collection' })
      await waitFor(() => expect(button).toBeDisabled())
      await user.hover(button.parentElement as HTMLElement)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        "You've reached the limit of 10 collections of each type.",
      )
    })

    it('keeps New collection enabled for an instructor at ten owned collections', () => {
      const collections = Array.from({ length: 10 }, (_, i) =>
        makeCollectionSummary({
          id: i + 1,
          type: 'sequence',
          owners: [{ kind: 'user', userId: INSTRUCTOR.id, name: INSTRUCTOR.name }],
        }),
      )
      renderPage({
        currentUser: INSTRUCTOR,
        collections,
      })
      expect(screen.getByRole('button', { name: 'New collection' })).toBeEnabled()
      expect(fetchCollectionsMock).not.toHaveBeenCalled()
    })

    it('shows the load error as a plain notification', () => {
      renderPage({ error: 'Failed to load collections.' })
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to load collections.')
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    })

    it('shows the create hint when there are no collections and no filters', () => {
      renderPage()
      expect(screen.getByTestId('collections-empty')).toHaveTextContent('No collections yet')
      expect(screen.getByTestId('collections-empty')).toHaveTextContent(
        /Create a collection to group images/,
      )
    })

    it('opens the create dialog from the empty-state link', async () => {
      renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Create a collection' }))
      expect(await screen.findByText('New Collection')).toBeInTheDocument()
    })

    it('shows the filter hint when filters exclude everything', () => {
      renderPage({ filters: { ...DEFAULT_COLLECTION_FILTERS, mine: true } })
      expect(screen.getByText('No collections match the current filters.')).toBeInTheDocument()
    })

    it('renders a card per collection and opens one on click', () => {
      const onOpenCollection = vi.fn()
      renderPage({
        collections: [
          makeCollectionSummary({ id: 1, name: 'First' }),
          makeCollectionSummary({ id: 2, name: 'Second' }),
        ],
        onOpenCollection,
      })
      const cards = screen.getAllByTestId('collection-card')
      expect(cards).toHaveLength(2)
      fireEvent.click(within(cards[1]).getByTestId('collection-card-action-area'))
      expect(onOpenCollection).toHaveBeenCalledWith(2)
    })

    it('desaturates a list card filed under a hidden category', () => {
      renderPage({
        collections: [makeCollectionSummary({ id: 1, categoryId: 11 })],
        categories: [
          makeCategory({
            id: 10,
            label: 'Italian',
            status: 'hidden',
            children: [makeCategory({ id: 11, label: 'Gothic', parentId: 10 })],
          }),
        ],
      })
      expect(screen.getByTestId('collection-card-action-area')).toHaveStyle({
        filter: 'grayscale(1)',
      })
      // Inherited hidden state desaturates but carries no marker — the
      // eye-off icon is reserved for the collection's own hidden flag.
      expect(screen.queryByRole('img', { name: 'Hidden by category' })).not.toBeInTheDocument()
      expect(screen.queryByRole('img', { name: 'Visibility: Hidden' })).not.toBeInTheDocument()
    })
  })

  it('keeps scope independent of Table/Graph and never offers Cards in Manage', async () => {
    const onDomainChange = vi.fn()
    renderPage({
      domainsEnabled: true,
      onDomainChange,
      filters: { ...DEFAULT_COLLECTION_FILTERS, domain: 'personal' },
      accessLevelsEnabled: true,
    })
    expect(screen.getByRole('heading', { name: 'Manage Collections' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cards view' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Table view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('Admin view')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
    await waitFor(() =>
      expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(1, undefined, false, 'personal'),
    )
    expect(screen.getByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    expect(onDomainChange).toHaveBeenCalledWith('all')
  })

  it.each([
    ['course', 'New course collection', 'New Course Collection'],
    ['personal', 'New personal collection', 'New Personal Collection'],
    ['all', 'New collection', 'New Collection'],
  ] as const)(
    'uses %s inventory context rather than the selected owner for creation',
    async (domain, action, heading) => {
      renderPage({
        domainsEnabled: true,
        currentUser: INSTRUCTOR,
        accessLevelsEnabled: true,
        filters: {
          ...DEFAULT_COLLECTION_FILTERS,
          domain,
          owner: { kind: 'user', userId: 88, name: 'Other owner' },
        },
      })
      fireEvent.click(screen.getByRole('button', { name: action }))
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
      if (domain === 'all')
        expect(screen.getByRole('button', { name: 'New course collection' })).toBeEnabled()
    },
  )

  it('keeps management actions off the app-bar gallery when domains are enabled', () => {
    renderPage({
      domainsEnabled: true,
      accessLevelsEnabled: true,
      myCollections: [],
      initialView: 'table',
    })
    expect(screen.queryByTestId('collections-view-toggle')).not.toBeInTheDocument()
    expect(screen.queryByText('Admin view')).not.toBeInTheDocument()
  })

  describe('views (#1629)', () => {
    it('switches between Cards, Table and Graph via the view toggle', async () => {
      renderPage({ collections: [makeCollectionSummary({ id: 1 })] })

      expect(screen.getByTestId('collections-grid')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      expect(await screen.findByTestId('collections-table')).toBeInTheDocument()
      expect(screen.queryByTestId('collections-grid')).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(1, undefined, false, undefined),
      )
      expect(await screen.findByTestId('collections-graph')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Cards view' }))
      expect(await screen.findByTestId('collections-grid')).toBeInTheDocument()
    })

    it('reports the current view upward via onViewChange (#1630)', async () => {
      const onViewChange = vi.fn()
      renderPage({ collections: [makeCollectionSummary({ id: 1 })], onViewChange })
      await waitFor(() => expect(onViewChange).toHaveBeenCalledWith('cards'))

      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() => expect(onViewChange).toHaveBeenCalledWith('graph'))
      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      await waitFor(() => expect(onViewChange).toHaveBeenCalledWith('table'))
    })

    it('refetches the graph when the order toggle changes', async () => {
      renderPage({ collections: [makeCollectionSummary({ id: 1 })] })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(1, undefined, false, undefined),
      )

      fireEvent.click(screen.getByRole('button', { name: '2nd order' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(2, undefined, false, undefined),
      )
      fireEvent.click(screen.getByRole('button', { name: '3rd order' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(3, undefined, false, undefined),
      )
    })

    it('disables Shared only at first order', async () => {
      renderPage({ collections: [makeCollectionSummary({ id: 1 })] })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(1, undefined, false, undefined),
      )
      expect(screen.getByRole('button', { name: 'Shared only' })).toBeDisabled()
    })

    it('does not refetch the graph on view round-trips (#1636)', async () => {
      renderPage({ collections: [makeCollectionSummary({ id: 1 })] })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(1))

      fireEvent.click(screen.getByRole('button', { name: 'Cards view' }))
      expect(await screen.findByTestId('collections-grid')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
      expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(1)
    })

    it('fetches the graph payload only while in graph view and full mode (#1631)', async () => {
      const rerenderWith = (
        rerender: (ui: React.ReactElement) => void,
        overrides: Partial<CollectionsPageProps>,
      ) => {
        const next = makeProps(overrides)
        rerender(
          <AuthContext.Provider value={makeAuth(ADMIN)}>
            <CollectionsPage {...next} />
          </AuthContext.Provider>,
        )
      }

      // Paged mode: the graph stays mounted but never triggers a fetch.
      const { rerender } = renderPage({
        collections: [makeCollectionSummary({ id: 1 })],
        listMode: 'paged',
      })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
      expect(fetchCollectionsGraphMock).not.toHaveBeenCalled()

      // Full mode in graph view fetches once.
      rerenderWith(rerender, {
        collections: [makeCollectionSummary({ id: 1 })],
        listMode: 'full',
      })
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(1))

      // Back in paged mode (Cards/Table page flip or poll), changed
      // collections must not refetch the hidden payload.
      rerenderWith(rerender, {
        collections: [makeCollectionSummary({ id: 2 })],
        listMode: 'paged',
      })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
      expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(1)

      // Re-entering graph mode with new full rows refetches once.
      rerenderWith(rerender, {
        collections: [makeCollectionSummary({ id: 3 })],
        listMode: 'full',
      })
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(2))
    })

    it('refetches the graph when a pending fetch was cancelled on view exit (#1631)', async () => {
      // A request that never settles — leaving Graph cancels it.
      fetchCollectionsGraphMock.mockReturnValue(new Promise(() => {}))
      renderPage({
        collections: [makeCollectionSummary({ id: 1 })],
        listMode: 'full',
      })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(1))

      fireEvent.click(screen.getByRole('button', { name: 'Cards view' }))
      expect(await screen.findByTestId('collections-grid')).toBeInTheDocument()

      // Same rows identity on re-entry: the recorded key from the cancelled
      // run must not suppress the refetch.
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalledTimes(2))
    })

    it('renders the graph with zero collections at 3rd order (#1636)', async () => {
      fetchCollectionsGraphMock.mockResolvedValue({
        order: 3,
        collections: [],
        images: [],
        categories: [{ id: 9, label: 'Anatomy', path: 'Anatomy', image_count: 3 }],
      })
      renderPage({ collections: [] })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      fireEvent.click(await screen.findByRole('button', { name: '3rd order' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(3, undefined, false, undefined),
      )

      // Isolated categories still have a graph — the collection empty
      // state must not hide it.
      expect(await screen.findByTestId('collections-graph')).toBeInTheDocument()
      expect(screen.queryByTestId('collections-empty')).not.toBeInTheDocument()
      const m = collectionsGraphProps.current?.model as { stats: { categories: number } }
      expect(m.stats.categories).toBe(1)
    })

    it('search commits filters.q to the server; graph only highlights nodes (#1631)', async () => {
      const onFiltersChange = vi.fn()
      const { rerender } = renderPage({
        onFiltersChange,
        collections: [
          makeCollectionSummary({ id: 1, name: 'Skull atlas' }),
          makeCollectionSummary({ id: 2, name: 'Pelvis set' }),
        ],
      })
      fireEvent.click(screen.getByRole('button', { name: 'Name' }))
      fireEvent.change(screen.getByLabelText('Filter collections by name'), {
        target: { value: 'skull' },
      })
      // Debounced 300 ms — nothing commits yet and every card stays (the
      // server re-queries; the page does not filter rows itself).
      expect(onFiltersChange).not.toHaveBeenCalled()
      await waitFor(() =>
        expect(onFiltersChange).toHaveBeenCalledWith({
          ...DEFAULT_COLLECTION_FILTERS,
          q: 'skull',
        }),
      )
      expect(screen.getAllByTestId('collection-card')).toHaveLength(2)
      expect(screen.getByText('Filters by name, description and owner.')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() => expect(fetchCollectionsGraphMock).toHaveBeenCalled())
      // Graph keeps the full set — q/visibility/category only drive the
      // highlight predicate, never drop nodes (#1631).
      const two = makeCollectionSummary({ id: 2, name: 'Pelvis set' })
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage
            {...makeProps({
              filters: { ...DEFAULT_COLLECTION_FILTERS, q: 'skull' },
              collections: [makeCollectionSummary({ id: 1, name: 'Skull atlas' }), two],
              total: 2,
            })}
          />
        </AuthContext.Provider>,
      )
      await waitFor(() => expect(collectionsGraphProps.current?.searchQuery).toBe('skull'))
      const matches = collectionsGraphProps.current?.matchesSearch as (id: number) => boolean
      expect(matches(1)).toBe(true)
      expect(matches(2)).toBe(false)
    })
  })

  describe('filters', () => {
    it('Cards shows the shared server-pagination footer and forwards page changes (#1631)', async () => {
      const user = userEvent.setup()
      const onPageChange = vi.fn()
      const onPageSizeChange = vi.fn()
      renderPage({
        collections: Array.from({ length: 5 }, (_, i) =>
          makeCollectionSummary({ id: i + 1, name: `C${i + 1}` }),
        ),
        total: 40,
        page: 0,
        pageSize: 5,
        onPageChange,
        onPageSizeChange,
      })
      expect(await screen.findByTestId('collections-grid')).toBeInTheDocument()
      // 0-based page state → the footer labels 1–5 of 40.
      expect(screen.getByText('1–5 of 40')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Go to next page' }))
      expect(onPageChange).toHaveBeenCalledWith(1)
      fireEvent.mouseDown(screen.getByRole('combobox', { name: /rows per page/i }))
      await user.click(await screen.findByRole('option', { name: '10' }))
      expect(onPageSizeChange).toHaveBeenCalledWith(10)
    })

    it('renders the unified heading and the FilterBar popovers', () => {
      renderPage()
      expect(screen.getByRole('heading', { name: 'Collections' })).toBeInTheDocument()
      for (const label of ['Name', 'Type', 'Owner', 'Visibility']) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
      }
    })

    it('the Type popover drives the shared filters', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      renderPage({ onFiltersChange })
      await user.click(screen.getByRole('button', { name: 'Type' }))
      await user.click(await screen.findByRole('menuitemradio', { name: 'Synchronized' }))
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        type: 'synchronized',
      })
    })

    it('selecting Owned by me from the Owner popover sets mine and clears the owner facet', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      renderPage({
        onFiltersChange,
        filters: { ...DEFAULT_COLLECTION_FILTERS, owner: { kind: 'user', userId: 5, name: 'X' } },
      })
      await user.click(screen.getByRole('button', { name: 'Owner' }))
      await user.click(await screen.findByRole('menuitemradio', { name: 'Owned by me' }))
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        mine: true,
        owner: 'any',
      })
    })

    it('lists owner options and selects one', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      const owner = { kind: 'user' as const, userId: 5, name: 'Ada Lovelace' }
      renderPage({
        onFiltersChange,
        ownerOptions: [owner, { kind: 'program', programId: 3, name: 'Radiography' }],
      })
      await user.click(screen.getByRole('button', { name: 'Owner' }))
      const menu = await screen.findByRole('menu')
      expect(within(menu).getByText('Owned by me')).toBeInTheDocument()
      expect(within(menu).getByText('Radiography (program)')).toBeInTheDocument()
      await user.click(within(menu).getByRole('menuitemradio', { name: 'Ada Lovelace' }))
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        mine: false,
        owner,
      })
    })

    it('offers the orphaned owner option only to admins', async () => {
      const user = userEvent.setup()
      const { unmount } = renderPage()
      await user.click(screen.getByRole('button', { name: 'Owner' }))
      expect(
        within(await screen.findByRole('menu')).getByText('No owner (orphaned)'),
      ).toBeInTheDocument()
      await user.keyboard('{Escape}')
      unmount()

      renderPage({ currentUser: INSTRUCTOR })
      await user.click(screen.getByRole('button', { name: 'Owner' }))
      expect(
        within(await screen.findByRole('menu')).queryByText('No owner (orphaned)'),
      ).not.toBeInTheDocument()
    })

    it('students get the Owned by me option but no named owners', async () => {
      const user = userEvent.setup()
      renderPage({
        currentUser: STUDENT,
        ownerOptions: [{ kind: 'user', userId: 5, name: 'Ada Lovelace' }],
      })
      await user.click(screen.getByRole('button', { name: 'Owner' }))
      const menu = await screen.findByRole('menu')
      expect(within(menu).getByText('Owned by me')).toBeInTheDocument()
      expect(within(menu).queryByText('Ada Lovelace')).not.toBeInTheDocument()
    })

    it('the Visibility facet commits to the server filters (#1631)', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      const { rerender } = renderPage({
        onFiltersChange,
        collections: [
          makeCollectionSummary({ id: 1, name: 'Pub', visibility: 'public' }),
          makeCollectionSummary({ id: 2, name: 'Priv', visibility: 'private' }),
        ],
      })
      await user.click(screen.getByRole('button', { name: 'Visibility' }))
      await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Public' }))
      // Server-side facet: the page forwards it; rows come back filtered.
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        visibility: ['public'],
      })
      // An active facet shows a summary chip once the parent re-renders.
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage
            {...makeProps({
              filters: { ...DEFAULT_COLLECTION_FILTERS, visibility: ['public'] },
            })}
          />
        </AuthContext.Provider>,
      )
      expect(await screen.findByText('Visibility: Public')).toBeInTheDocument()
    })

    it('the Scope facet splits student-curated rows from the rest', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      const { rerender } = renderPage({
        onFiltersChange,
        collections: [
          makeCollectionSummary({ id: 1, name: 'Student pub', studentCurated: true }),
          makeCollectionSummary({ id: 2, name: 'Faculty pub' }),
        ],
      })
      await user.click(screen.getByRole('button', { name: 'Scope' }))
      await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Student-curated' }))
      // Server-side facet: the page forwards it; rows come back filtered.
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        scope: ['student'],
      })
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage
            {...makeProps({
              filters: { ...DEFAULT_COLLECTION_FILTERS, scope: ['student'] },
            })}
          />
        </AuthContext.Provider>,
      )
      expect(await screen.findByText('Scope: Student-curated')).toBeInTheDocument()
    })

    it('shows "No matching collections" when the server returns an empty page', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      const { rerender } = renderPage({
        onFiltersChange,
        collections: [],
        total: 0,
        filters: { ...DEFAULT_COLLECTION_FILTERS, visibility: ['public'] },
      })
      expect(await screen.findByTestId('collections-empty')).toHaveTextContent(
        'No matching collections',
      )
      expect(screen.getByTestId('collections-empty')).toHaveTextContent(
        'No collections match the current filters.',
      )
      expect(screen.queryByTestId('collections-grid')).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Clear all' }))
      expect(onFiltersChange).toHaveBeenCalledWith(DEFAULT_COLLECTION_FILTERS)
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage
            {...makeProps({
              collections: [makeCollectionSummary({ id: 1 }), makeCollectionSummary({ id: 2 })],
              total: 2,
            })}
          />
        </AuthContext.Provider>,
      )
      expect(await screen.findByTestId('collections-grid')).toBeInTheDocument()
      expect(screen.getAllByTestId('collection-card')).toHaveLength(2)
      expect(screen.queryByTestId('collections-empty')).not.toBeInTheDocument()
    })

    it('keeps the table mounted through an empty page and reflects controlled sort (#1631)', async () => {
      const onSortChange = vi.fn()
      renderPage({
        initialView: 'table',
        collections: [],
        total: 40,
        sort: { key: 'name', direction: 'asc' },
        onSortChange,
      })
      const table = await screen.findByTestId('collections-table')
      // aria-sort comes from the controlled props, not internal state.
      expect(within(table).getByText('Name').closest('th')).toHaveAttribute(
        'aria-sort',
        'ascending',
      )
      fireEvent.click(within(table).getByText('Name'))
      expect(onSortChange).toHaveBeenCalledWith({ key: 'name', direction: 'desc' })
    })

    it('Clear all resets the server filters and the client facets', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      renderPage({
        onFiltersChange,
        filters: { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence', mine: true },
      })
      await user.click(screen.getByRole('button', { name: 'Clear all' }))
      expect(onFiltersChange).toHaveBeenCalledWith(DEFAULT_COLLECTION_FILTERS)
    })

    it('deleting a summary chip clears only that facet', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      renderPage({
        onFiltersChange,
        filters: { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence' },
      })
      const chip = (await screen.findByText('Type: Sequence')).closest('.MuiChip-root')!
      await user.click(within(chip as HTMLElement).getByTestId('CancelIcon'))
      expect(onFiltersChange).toHaveBeenCalledWith({ ...DEFAULT_COLLECTION_FILTERS, type: 'all' })
    })

    it('Choose columns is hidden outside table view and toggling a column adds its header', async () => {
      const user = userEvent.setup()
      localStorage.setItem('hriv_user', JSON.stringify({ id: ADMIN.id }))
      renderPage({ collections: [makeCollectionSummary({ id: 1 })] })
      // The button always renders (it reserves the FilterBar's height in
      // every view) but is hidden/unreachable outside table view.
      const hiddenButton = screen.getByText('Choose columns').closest('button')!
      expect(hiddenButton).not.toBeVisible()

      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      await user.click(await screen.findByRole('button', { name: 'Choose columns' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('checkbox', { name: 'ID' }))
      await user.click(within(dialog).getByRole('button', { name: 'Done' }))
      expect(await screen.findByText('ID')).toBeInTheDocument()
    })
  })

  describe('My Collections sections (#2102, collection homes)', () => {
    const personal = makeCollectionSummary({
      id: 1,
      name: 'My revision set',
      type: 'sequence',
      categoryId: null,
      owners: [{ kind: 'user', userId: 3, name: 'Instructor', role: 'instructor' }],
    })
    const course = makeCollectionSummary({
      id: 2,
      name: 'Lab 2 practical',
      type: 'synchronized',
      categoryId: 10,
      owners: [{ kind: 'user', userId: 3, name: 'Instructor', role: 'instructor' }],
    })
    const anatomy = makeCategory({ id: 10, label: 'Anatomy' })
    const homesProps: Partial<CollectionsPageProps> = {
      currentUser: INSTRUCTOR,
      collectionHomesEnabled: true,
      myCollections: [personal, course],
      categories: [anatomy],
    }

    it('keeps only owned Personal cards searchable and manageable under domains', () => {
      const peer = makeCollectionSummary({
        id: 9,
        name: 'Peer revision set',
        visibility: 'public',
        categoryId: null,
        owners: [{ kind: 'user', userId: 2, name: 'Student', role: 'student' }],
      })
      const onManageCollection = vi.fn()
      renderPage({
        ...homesProps,
        domainsEnabled: true,
        onManageCollection,
        myCollections: [personal, course, peer],
      })
      expect(screen.getByRole('heading', { name: 'Personal Collections' })).toBeInTheDocument()
      expect(screen.queryByRole('tab')).not.toBeInTheDocument()
      expect(screen.getAllByTestId('collection-card')).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: 'Manage My revision set images' }))
      expect(onManageCollection).toHaveBeenCalledWith(personal.id)
      fireEvent.change(screen.getByLabelText('Search personal collections'), {
        target: { value: 'Peer' },
      })
      expect(screen.getByText('No matching collections')).toBeInTheDocument()
    })

    it('lets a curator share a Personal collection without filing or hiding it', async () => {
      const user = userEvent.setup()
      const onCreate = vi.fn().mockResolvedValue(makeCollection({ id: 19 }))
      renderPage({
        ...homesProps,
        domainsEnabled: true,
        accessLevelsEnabled: true,
        onCreate,
        myCollections: [course],
      })
      expect(screen.getByText('No collections yet')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'New personal collection' }))
      expect(screen.getByRole('radio', { name: /Private/ })).toBeChecked()
      await user.click(screen.getByRole('radio', { name: /Public/ }))
      expect(screen.queryByRole('radio', { name: /Restricted/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Hide Collection/i })).not.toBeInTheDocument()
      await user.type(screen.getByLabelText('Collection name'), 'Review')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      expect(onCreate.mock.calls[0][0]).toMatchObject({
        name: 'Review',
        categoryId: null,
        visibility: 'public',
        hidden: false,
      })
    })

    it('renders the My Collections / Course Collections tabs with the category path, and no fleet facets', async () => {
      renderPage(homesProps)

      expect(screen.getByRole('heading', { level: 1, name: 'Collections' })).toBeInTheDocument()
      const tabs = screen.getByTestId('my-collections-tabs')
      const myTab = within(tabs).getByRole('tab', { name: 'My Collections' })
      const courseTab = within(tabs).getByRole('tab', { name: 'Course Collections' })
      expect(myTab).toHaveAttribute('aria-selected', 'true')
      expect(courseTab).toHaveAttribute('aria-selected', 'false')

      // My Collections is the default tab — the personal grid.
      const personalGrid = screen.getByTestId('my-collections-personal-grid')
      expect(within(personalGrid).getByText('My revision set')).toBeInTheDocument()
      expect(screen.queryByTestId('my-collections-courses-grid')).not.toBeInTheDocument()

      // Course Collections carries filed tiles captioned with the category path.
      fireEvent.click(courseTab)
      const courseGrid = await screen.findByTestId('my-collections-courses-grid')
      expect(within(courseGrid).getByText('Lab 2 practical')).toBeInTheDocument()
      expect(within(courseGrid).getByText('Anatomy')).toBeInTheDocument()
      expect(screen.queryByTestId('my-collections-personal-grid')).not.toBeInTheDocument()
      // The fleet surfaces stay out of the sections: no facet bar, no fleet grid.
      expect(screen.queryByTestId('collections-grid')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Choose columns' })).not.toBeInTheDocument()
    })

    it('drops the move action on My Collections tiles but keeps it on Course Collections tiles', async () => {
      renderPage({ ...homesProps, onMoveCollection: vi.fn() })

      // Personal tiles have no move affordance — filing a personal
      // collection happens in its Edit dialog (#2102 follow-up).
      expect(
        screen.queryByRole('button', { name: 'Move My revision set to a category' }),
      ).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('tab', { name: 'Course Collections' }))
      expect(
        await screen.findByRole('button', { name: 'Move Lab 2 practical to a category' }),
      ).toBeInTheDocument()
    })

    it('keeps Table/Graph staff-only: the student sees a flat grid, no tabs and no toggle', async () => {
      const own = makeCollectionSummary({
        id: 5,
        name: 'Student set',
        categoryId: null,
        owners: [{ kind: 'user', userId: 2, name: 'Student', role: 'student' }],
      })
      renderPage({
        ...homesProps,
        currentUser: STUDENT,
        myCollections: [own],
        // Even a legacy table seed cannot leave the sections.
        initialView: 'table',
      })

      expect(await screen.findByTestId('my-collections-grid')).toBeInTheDocument()
      expect(screen.queryByTestId('my-collections-tabs')).not.toBeInTheDocument()
      expect(screen.queryByTestId('collections-view-toggle')).not.toBeInTheDocument()
      expect(screen.queryByTestId('collections-table')).not.toBeInTheDocument()
    })

    it('lets staff switch between the sections and the fleet surfaces', async () => {
      renderPage({
        ...homesProps,
        collections: [makeCollectionSummary({ id: 9, name: 'Fleet row' })],
        total: 1,
      })

      // The toggle keeps only the fleet entries under homes — the tabs
      // replace its Mine/Cards entry (#2102 follow-up).
      const toggle = screen.getByTestId('collections-view-toggle')
      expect(within(toggle).queryByRole('button', { name: 'Mine view' })).not.toBeInTheDocument()
      expect(within(toggle).queryByRole('button', { name: 'Cards view' })).not.toBeInTheDocument()
      expect(within(toggle).getByRole('button', { name: 'Table view' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      expect(await screen.findByTestId('collections-table')).toBeInTheDocument()
      // Staff keep the fleet facets on the table; the tab strip stays
      // visible with nothing selected.
      expect(screen.getByRole('button', { name: 'Choose columns' })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'My Collections' })).toHaveAttribute(
        'aria-selected',
        'false',
      )

      // Picking a tab returns to the sections.
      fireEvent.click(screen.getByRole('tab', { name: 'My Collections' }))
      expect(await screen.findByTestId('my-collections-personal-grid')).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'My Collections' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    })

    it('searches and sorts the sections client-side without touching the fleet filters', async () => {
      const onFiltersChange = vi.fn()
      const user = userEvent.setup()
      renderPage({ ...homesProps, onFiltersChange })

      await user.type(screen.getByRole('textbox', { name: 'Search my collections' }), 'revision')
      expect(await screen.findByText('My revision set')).toBeInTheDocument()
      expect(screen.queryByText('Lab 2 practical')).not.toBeInTheDocument()
      expect(onFiltersChange).not.toHaveBeenCalled()

      await user.clear(screen.getByRole('textbox', { name: 'Search my collections' }))
      await user.click(screen.getByRole('combobox', { name: 'Sort my collections' }))
      await user.click(await screen.findByRole('option', { name: 'Name (A–Z)' }))
      const personalGrid = screen.getByTestId('my-collections-personal-grid')
      expect(within(personalGrid).getByText('My revision set')).toBeInTheDocument()
    })

    it('opens the member manager through the card Manage affordance', async () => {
      const onManageCollection = vi.fn()
      renderPage({ ...homesProps, onManageCollection })

      await userEvent.click(screen.getByRole('button', { name: 'Manage My revision set images' }))
      expect(onManageCollection).toHaveBeenCalledWith(1)
    })

    it('surfaces a feed error instead of a misleading empty state', async () => {
      renderPage({ ...homesProps, myCollections: [], myCollectionsError: true })

      expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument()
      expect(screen.queryByTestId('collections-empty')).not.toBeInTheDocument()
    })

    it('never lets a fleet-list error blank the sections', async () => {
      renderPage({ ...homesProps, error: 'fleet fetch failed' })

      expect(await screen.findByTestId('my-collections-personal-grid')).toBeInTheDocument()
      expect(screen.queryByText('fleet fetch failed')).not.toBeInTheDocument()
    })

    it('shows the loading spinner until the feed arrives', () => {
      renderPage({ ...homesProps, myCollections: null })
      expect(screen.getByLabelText('Loading collections')).toBeInTheDocument()
    })

    it('shows the create empty state when the caller owns nothing', async () => {
      renderPage({ ...homesProps, myCollections: [] })
      const empty = await screen.findByTestId('collections-empty')
      expect(empty).toHaveTextContent('No collections yet')
      expect(within(empty).getByRole('button', { name: 'Create a collection' }))
    })

    it.each([false, true])(
      'counts legacy filed ownership toward student caps (domains=%s)',
      async (domainsEnabled) => {
        const owned = Array.from({ length: 20 }, (_, i) =>
          makeCollectionSummary({
            id: 100 + i,
            name: `Set ${i}`,
            type: i < 10 ? 'sequence' : 'synchronized',
            categoryId: i === 0 ? 10 : null,
            owners: [{ kind: 'user', userId: 2, name: 'Student', role: 'student' }],
          }),
        )
        renderPage({ ...homesProps, domainsEnabled, currentUser: STUDENT, myCollections: owned })

        expect(await screen.findByTestId('my-collections-grid')).toBeInTheDocument()
        expect(screen.getAllByTestId('collection-card')).toHaveLength(domainsEnabled ? 19 : 20)
        await waitFor(() =>
          expect(screen.getByRole('button', { name: /New (personal )?collection/ })).toBeDisabled(),
        )
        // The caps effect reuses the App-owned feed — no duplicate request.
        expect(fetchCollectionsMock).not.toHaveBeenCalled()
      },
    )
  })

  describe('merged table (Manage → Collections)', () => {
    it('opens on Table when initialView is table', async () => {
      renderPage({ initialView: 'table', collections: [makeCollectionSummary({ id: 1 })] })
      expect(await screen.findByTestId('collections-table')).toBeInTheDocument()
    })

    it('the Category facet commits the picked category id to the server filters (#1631)', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      const { rerender } = renderPage({
        initialView: 'table',
        onFiltersChange,
        categories: [
          makeCategory({
            id: 10,
            label: 'Anatomy',
            children: [makeCategory({ id: 12, label: 'Skull', parentId: 10 })],
          }),
          makeCategory({ id: 11, label: 'Histology' }),
        ],
        collections: [
          makeCollectionSummary({ id: 1, name: 'Under skull', categoryId: 12 }),
          makeCollectionSummary({ id: 2, name: 'Under histology', categoryId: 11 }),
          makeCollectionSummary({ id: 3, name: 'Unfiled one', categoryId: null }),
        ],
      })
      await user.click(
        screen
          .getAllByRole('button', { name: 'Category' })
          .find((b) => b.getAttribute('aria-haspopup') === 'menu')!,
      )
      await user.click(await screen.findByRole('menuitemcheckbox', { name: /Anatomy/ }))
      // Server-side facet — the server expands descendants; the page sends
      // only the picked id and the parent re-queries the rows.
      expect(onFiltersChange).toHaveBeenCalledWith({
        ...DEFAULT_COLLECTION_FILTERS,
        categoryIds: [10],
      })
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage
            {...makeProps({
              initialView: 'table',
              categories: [
                makeCategory({
                  id: 10,
                  label: 'Anatomy',
                  children: [makeCategory({ id: 12, label: 'Skull', parentId: 10 })],
                }),
                makeCategory({ id: 11, label: 'Histology' }),
              ],
              filters: { ...DEFAULT_COLLECTION_FILTERS, categoryIds: [10] },
              collections: [makeCollectionSummary({ id: 1, name: 'Under skull', categoryId: 12 })],
              total: 1,
            })}
          />
        </AuthContext.Provider>,
      )
      expect(screen.getByText('Category: Anatomy')).toBeInTheDocument()
    })

    it('shows the Visibility column to curators by default and never to students', async () => {
      const { unmount } = renderPage({
        initialView: 'table',
        collections: [makeCollectionSummary({ id: 1, name: 'Row' })],
      })
      expect(await screen.findByRole('switch', { name: 'Visibility for Row' })).toBeInTheDocument()
      unmount()

      const user = userEvent.setup()
      renderPage({
        currentUser: STUDENT,
        initialView: 'table',
        collections: [makeCollectionSummary({ id: 1, name: 'Row' })],
      })
      await screen.findByTestId('collections-table')
      expect(screen.queryByRole('switch', { name: 'Visibility for Row' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Choose columns' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).queryByRole('checkbox', { name: 'Visibility' })).toBeNull()
    })

    it('bulk-edits the selected rows and clears the selection', async () => {
      const user = userEvent.setup()
      const onBulkUpdate = vi.fn().mockResolvedValue(undefined)
      renderPage({
        initialView: 'table',
        onBulkUpdate,
        onBulkDelete: vi.fn(),
        categories: [makeCategory({ id: 11, label: 'Histology' })],
        collections: [
          makeCollectionSummary({ id: 1, name: 'One' }),
          makeCollectionSummary({ id: 2, name: 'Two' }),
        ],
      })
      expect(screen.queryByRole('button', { name: /Bulk Edit/ })).toBeNull()
      await user.click(screen.getByRole('checkbox', { name: 'Select One' }))
      await user.click(screen.getByRole('button', { name: 'Bulk Edit (1 selected)' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('switch', { name: /visible to students/i }))
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))
      // The third argument carries the full selected rows (possibly off-page, #1631).
      await waitFor(() =>
        expect(onBulkUpdate).toHaveBeenCalledWith([1], { hidden: true }, [
          expect.objectContaining({ id: 1, name: 'One' }),
        ]),
      )
      await waitFor(() => expect(screen.queryByRole('button', { name: /Bulk Edit/ })).toBeNull())
    })

    it('keeps a selected row that pages out, and refreshes its data when it returns (#1631)', async () => {
      const user = userEvent.setup()
      const one = makeCollectionSummary({ id: 1, name: 'One' })
      const oneRenamed = makeCollectionSummary({ id: 1, name: 'One (renamed)' })
      const two = makeCollectionSummary({ id: 2, name: 'Two' })
      const props = {
        initialView: 'table' as const,
        onBulkUpdate: vi.fn().mockResolvedValue(undefined),
        onBulkDelete: vi.fn(),
      }
      const { rerender } = renderPage({ ...props, collections: [one, two], total: 2 })
      await user.click(screen.getByRole('checkbox', { name: 'Select One' }))
      expect(screen.getByRole('button', { name: 'Bulk Edit (1 selected)' })).toBeInTheDocument()
      const rerenderWith = (collections: (typeof one)[]) =>
        rerender(
          <AuthContext.Provider value={makeAuth(ADMIN)}>
            <CollectionsPage {...makeProps({ ...props, collections, total: collections.length })} />
          </AuthContext.Provider>,
        )
      // The row is not on this page (server-paged away) — the off-page
      // selection is kept so the bulk count still includes it.
      rerenderWith([two])
      expect(screen.getByRole('button', { name: 'Bulk Edit (1 selected)' })).toBeInTheDocument()
      // When it returns on a later page the selection refreshes to the
      // fresh row data and stays checked.
      rerenderWith([oneRenamed, two])
      expect(screen.getByRole('checkbox', { name: 'Select One (renamed)' })).toBeChecked()
      await user.click(screen.getByRole('button', { name: 'Bulk Edit (1 selected)' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('switch', { name: /visible to students/i }))
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))
      await waitFor(() =>
        expect(props.onBulkUpdate).toHaveBeenCalledWith([1], { hidden: true }, [
          expect.objectContaining({ id: 1, name: 'One (renamed)' }),
        ]),
      )
    })

    it('revalidates the selection and drops only confirmed-missing rows on a bulk 404 (#1631)', async () => {
      const user = userEvent.setup()
      const one = makeCollectionSummary({ id: 1, name: 'One' })
      const two = makeCollectionSummary({ id: 2, name: 'Two' })
      const onBulkUpdate = vi
        .fn()
        .mockRejectedValue(new ApiError(404, 'One or more collections not found'))
      const props = { initialView: 'table' as const, onBulkUpdate, onBulkDelete: vi.fn() }
      const { rerender } = renderPage({ ...props, collections: [one, two], total: 2 })
      await user.click(screen.getByRole('checkbox', { name: 'Select One' }))
      await user.click(screen.getByRole('checkbox', { name: 'Select Two' }))

      // Page over so id 1 is off-page but still selected — the bulk call
      // 404s. The probes pin the missing row precisely: the off-page id 1
      // still exists, while the on-page id 2 was deleted under a stale page.
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage {...makeProps({ ...props, collections: [two], total: 2 })} />
        </AuthContext.Provider>,
      )
      fetchCollectionMock.mockImplementation(async (id: number) => {
        if (id === 2) throw new ApiError(404, 'Collection not found')
        return makeApiCollection({ id })
      })
      await user.click(screen.getByRole('button', { name: 'Bulk Edit (2 selected)' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('switch', { name: /visible to students/i }))
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))

      // The rethrown ApiError carries the explanatory detail, which the
      // dialog surfaces via `userMessage` (#1631).
      expect(
        await within(dialog).findByText(
          '1 selected collection no longer exists and was removed from the selection. Please try again.',
        ),
      ).toBeInTheDocument()
      // Only the confirmed-missing id 2 was dropped — the off-page id 1 is
      // kept, so the dialog still edits one row.
      await waitFor(() =>
        expect(within(dialog).getByText(/Editing 1 selected collection\./)).toBeInTheDocument(),
      )
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      // Back on the page showing id 1, it is still selected.
      rerender(
        <AuthContext.Provider value={makeAuth(ADMIN)}>
          <CollectionsPage {...makeProps({ ...props, collections: [one, two], total: 2 })} />
        </AuthContext.Provider>,
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: /Bulk Edit \(1 selected\)/ }),
        ).toBeInTheDocument(),
      )
      expect(screen.getByRole('checkbox', { name: 'Select One' })).toBeChecked()
    })

    it('closes the dialog and snacks when the 404 revalidation empties the selection (#1631)', async () => {
      const user = userEvent.setup()
      const one = makeCollectionSummary({ id: 1, name: 'One' })
      const onBulkUpdate = vi
        .fn()
        .mockRejectedValue(new ApiError(404, 'One or more collections not found'))
      const onViewerError = vi.fn()
      renderPage({
        initialView: 'table',
        onBulkUpdate,
        onBulkDelete: vi.fn(),
        onViewerError,
        collections: [one],
      })
      await user.click(screen.getByRole('checkbox', { name: 'Select One' }))
      fetchCollectionMock.mockRejectedValue(new ApiError(404, 'Collection not found'))

      await user.click(screen.getByRole('button', { name: 'Bulk Edit (1 selected)' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('switch', { name: /visible to students/i }))
      await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))

      // The probe removed the only selected row — the dialog closes and the
      // explanation goes to the snack instead of the dialog's error alert.
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(onViewerError).toHaveBeenCalledWith(
        '1 selected collection no longer exists and was removed from the selection. Please try again.',
      )
      // No selection remains — no bulk affordance, and no retry can fire an
      // empty bulk request.
      expect(screen.queryByRole('button', { name: /Bulk Edit/ })).not.toBeInTheDocument()
      expect(onBulkUpdate).toHaveBeenCalledTimes(1)
    })

    it('opens the edit dialog from the row menu', async () => {
      const user = userEvent.setup()
      const loadCollection = vi.fn().mockResolvedValue(makeCollection({ id: 1, name: 'One' }))
      renderPage({
        initialView: 'table',
        loadCollection,
        collections: [makeCollectionSummary({ id: 1, name: 'One' })],
      })
      await user.click(screen.getByRole('button', { name: 'Actions for One' }))
      await user.click(screen.getByRole('menuitem', { name: 'Edit' }))
      await waitFor(() => expect(loadCollection).toHaveBeenCalledWith(1))
      expect(await screen.findByRole('dialog')).toBeInTheDocument()
    })
  })

  describe('create / edit', () => {
    it('shows New collection for staff (staff create with student parity)', () => {
      renderPage({ currentUser: STAFF })
      expect(screen.getByRole('button', { name: 'New collection' })).toBeInTheDocument()
    })

    it('offers staff the empty-state create affordance too', async () => {
      const user = userEvent.setup()
      const onCreate = vi.fn().mockResolvedValue(undefined)
      renderPage({ currentUser: STAFF, collections: [], onCreate })
      const link = await screen.findByRole('button', { name: 'Create a collection' })
      await user.click(link)
      expect(await screen.findByText('New Collection')).toBeInTheDocument()
    })

    it('opens the create dialog and forwards the values to onCreate', async () => {
      const user = userEvent.setup()
      const created = makeCollection({ id: 42 })
      const onCreate = vi.fn().mockResolvedValue(created)
      const onOpenCollection = vi.fn()
      renderPage({ currentUser: STAFF, onCreate, onOpenCollection })
      await user.click(screen.getByRole('button', { name: 'New collection' }))
      expect(await screen.findByText('New Collection')).toBeInTheDocument()
      await user.type(screen.getByLabelText('Collection name'), 'Skulls')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1))
      expect(onCreate.mock.calls[0][0]).toMatchObject({ name: 'Skulls', type: 'sequence' })
      expect(onOpenCollection).toHaveBeenCalledWith(created.id)
      await waitFor(() => expect(screen.queryByText('New Collection')).not.toBeInTheDocument())
    })

    it('loads the full record before editing from a card and calls onUpdate with the version', async () => {
      const user = userEvent.setup()
      const full = makeCollection({ id: 1, name: 'Full record', version: 6 })
      const loadCollection = vi.fn().mockResolvedValue(full)
      const onUpdate = vi.fn().mockResolvedValue(undefined)
      renderPage({
        collections: [makeCollectionSummary({ id: 1, name: 'Summary' })],
        loadCollection,
        onUpdate,
      })
      await user.click(screen.getByRole('button', { name: 'Edit Summary' }))
      expect(loadCollection).toHaveBeenCalledWith(1)
      expect(await screen.findByText('Edit Collection')).toBeInTheDocument()
      const nameField = screen.getByDisplayValue('Full record')
      await user.clear(nameField)
      await user.type(nameField, 'Renamed record')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
      expect(onUpdate.mock.calls[0][0]).toBe(1)
      expect(onUpdate.mock.calls[0][2]).toBe(6)
    })

    it('surfaces an error when the full record cannot be loaded for editing', async () => {
      const user = userEvent.setup()
      renderPage({
        collections: [makeCollectionSummary({ id: 1, name: 'Summary' })],
        loadCollection: vi.fn().mockRejectedValue(new ApiError(403, 'Forbidden')),
      })
      await user.click(screen.getByRole('button', { name: 'Edit Summary' }))
      expect(await screen.findByText('Forbidden')).toBeInTheDocument()
      expect(screen.queryByText('Edit Collection')).not.toBeInTheDocument()
    })

    it('opens the most recently clicked collection when an earlier edit load finishes last', async () => {
      const user = userEvent.setup()
      const resolvers = new Map<number, (value: ReturnType<typeof makeCollection>) => void>()
      const loadCollection = vi.fn(
        (id: number) =>
          new Promise<ReturnType<typeof makeCollection>>((resolve) => {
            resolvers.set(id, resolve)
          }),
      )
      renderPage({
        collections: [
          makeCollectionSummary({ id: 1, name: 'First' }),
          makeCollectionSummary({ id: 2, name: 'Second' }),
        ],
        loadCollection,
      })
      await user.click(screen.getByRole('button', { name: 'Edit First' }))
      await user.click(screen.getByRole('button', { name: 'Edit Second' }))
      expect(loadCollection).toHaveBeenCalledTimes(2)

      await act(async () => {
        resolvers.get(2)!(makeCollection({ id: 2, name: 'Second full' }))
      })
      expect(await screen.findByText('Edit Collection')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Second full')).toBeInTheDocument()

      await act(async () => {
        resolvers.get(1)!(makeCollection({ id: 1, name: 'First full' }))
      })
      expect(screen.getByDisplayValue('Second full')).toBeInTheDocument()
      expect(screen.queryByDisplayValue('First full')).not.toBeInTheDocument()
    })

    it('keeps the create form when an earlier edit load finishes after New collection', async () => {
      const user = userEvent.setup()
      let resolveLoad!: (value: ReturnType<typeof makeCollection>) => void
      const loadCollection = vi.fn(
        () =>
          new Promise<ReturnType<typeof makeCollection>>((resolve) => {
            resolveLoad = resolve
          }),
      )
      renderPage({
        collections: [makeCollectionSummary({ id: 1, name: 'First' })],
        loadCollection,
      })
      await user.click(screen.getByRole('button', { name: 'Edit First' }))
      await user.click(screen.getByRole('button', { name: 'New collection' }))
      expect(await screen.findByText('New Collection')).toBeInTheDocument()

      await act(async () => {
        resolveLoad(makeCollection({ id: 1, name: 'First full' }))
      })
      expect(screen.getByText('New Collection')).toBeInTheDocument()
      expect(screen.queryByText('Edit Collection')).not.toBeInTheDocument()
      expect(screen.queryByDisplayValue('First full')).not.toBeInTheDocument()
    })
  })

  // Delete lives only inside the edit dialog (#1554) — same click-to-confirm
  // pattern as EditImageModal; there is no card or detail-header delete.
  describe('delete (in the edit dialog)', () => {
    it('confirms before deleting and closes the dialog on success', async () => {
      const user = userEvent.setup()
      const onDelete = vi.fn().mockResolvedValue(undefined)
      const editing = makeCollection({ id: 4, name: 'Doomed' })
      renderPage({
        collections: [makeCollectionSummary({ id: 4, name: 'Doomed' })],
        loadCollection: vi.fn().mockResolvedValue(editing),
        onDelete,
      })
      await user.click(screen.getByRole('button', { name: 'Edit Doomed' }))
      const dialog = await screen.findByRole('dialog')
      const deleteButton = within(dialog).getByRole('button', { name: 'Delete Collection' })
      expect(onDelete).not.toHaveBeenCalled()
      await user.click(deleteButton)
      await user.click(within(dialog).getByRole('button', { name: 'Confirm Delete Collection' }))
      await waitFor(() => expect(onDelete).toHaveBeenCalledWith(4))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('arms the delete button without deleting on the first click', async () => {
      const user = userEvent.setup()
      const onDelete = vi.fn()
      renderPage({
        collections: [makeCollectionSummary({ id: 4, name: 'Kept' })],
        loadCollection: vi.fn().mockResolvedValue(makeCollection({ id: 4, name: 'Kept' })),
        onDelete,
      })
      await user.click(screen.getByRole('button', { name: 'Edit Kept' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete Collection' }))
      expect(
        within(dialog).getByRole('button', { name: 'Confirm Delete Collection' }),
      ).toBeInTheDocument()
      expect(onDelete).not.toHaveBeenCalled()
    })

    it('keeps the dialog open and shows the API message when deletion fails', async () => {
      const user = userEvent.setup()
      const onDelete = vi.fn().mockRejectedValue(new ApiError(403, 'Not yours'))
      renderPage({
        collections: [makeCollectionSummary({ id: 4, name: 'Locked' })],
        loadCollection: vi.fn().mockResolvedValue(makeCollection({ id: 4, name: 'Locked' })),
        onDelete,
      })
      await user.click(screen.getByRole('button', { name: 'Edit Locked' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete Collection' }))
      await user.click(within(dialog).getByRole('button', { name: 'Confirm Delete Collection' }))
      expect(await within(dialog).findByText('Not yours')).toBeInTheDocument()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('closes the detail view after deleting the open collection', async () => {
      const user = userEvent.setup()
      const onCloseCollection = vi.fn()
      const onDelete = vi.fn().mockResolvedValue(undefined)
      const detail = makeCollection({ id: 9, name: 'Open one' })
      renderPage({ selectedCollectionId: 9, detail, onCloseCollection, onDelete })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete Collection' }))
      await user.click(within(dialog).getByRole('button', { name: 'Confirm Delete Collection' }))
      await waitFor(() => expect(onDelete).toHaveBeenCalledWith(9))
      await waitFor(() => expect(onCloseCollection).toHaveBeenCalled())
    })
  })

  describe('detail placeholder', () => {
    it('shows a spinner while the detail loads', () => {
      renderPage({ selectedCollectionId: 9, detailLoading: true })
      expect(screen.getByRole('progressbar')).toBeInTheDocument()
      expect(screen.queryByText('Collections')).not.toBeInTheDocument()
    })

    it('shows the not-found error with a way back to the list', () => {
      const onCloseCollection = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detailError: 'This collection could not be found.',
        onCloseCollection,
      })
      expect(screen.getByTestId('collection-detail-error')).toHaveTextContent(
        'This collection could not be found.',
      )
      fireEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(onCloseCollection).toHaveBeenCalled()
    })

    it('mounts the synchronized viewer with the header and wired callbacks (#1417)', () => {
      const onOpenImage = vi.fn()
      const onSaveViewport = vi.fn().mockResolvedValue(undefined)
      const onCollectionImageRenewed = vi.fn()
      const onViewerError = vi.fn()
      const images = [
        makeImage({ id: 21, name: 'Frontal' }),
        makeImage({ id: 22, name: 'Lateral' }),
      ]
      const detail = makeCollection({
        id: 9,
        type: 'synchronized',
        images,
        description: 'Two views',
      })
      renderPage({
        selectedCollectionId: 9,
        detail,
        onOpenImage,
        onSaveViewport,
        onCollectionImageRenewed,
        onViewerError,
      })

      expect(screen.getByTestId('collection-detail')).toBeInTheDocument()
      // No <h1> — the collection name is the breadcrumb's trailing item,
      // followed by the image count like the image/category header (#1564).
      const crumb = screen.getByTestId('collection-breadcrumb')
      expect(within(crumb).getByText('Skull comparison')).toBeInTheDocument()
      expect(within(crumb).getByText('(2 images)')).toBeInTheDocument()
      expect(screen.getByText('Two views')).toBeInTheDocument()
      expect(screen.getByTestId('synchronized-collection-viewer')).toBeInTheDocument()
      // The header exposes the slot the viewer's Restore/Save controls
      // portal into, beside the description (#1683).
      const actionsSlot = screen.getByTestId('synchronized-viewer-actions')
      expect(actionsSlot).toBeInTheDocument()

      const props = synchronizedViewerProps.current!
      expect(props.actionsContainer).toBe(actionsSlot)
      expect(props.collection).toBe(detail)
      void (props.onSaveViewport as (s: Record<string, unknown>) => Promise<unknown>)({
        '21': { zoom: 1, x: 0.5, y: 0.5, rotation: 0 },
      })
      expect(onSaveViewport).toHaveBeenCalledWith(9, {
        '21': { zoom: 1, x: 0.5, y: 0.5, rotation: 0 },
      })
      ;(props.onOpenImage as (img: unknown) => void)(images[0])
      expect(onOpenImage).toHaveBeenCalledWith(images[0])
      ;(props.onImageRenewed as (img: unknown) => void)({ id: 21 })
      expect(onCollectionImageRenewed).toHaveBeenCalledWith(9, { id: 21 })
      ;(props.onError as (m: string) => void)('boom')
      expect(onViewerError).toHaveBeenCalledWith('boom')
    })

    it('mounts the sequence viewer with the header and wired callbacks (#1416)', () => {
      const onOpenImage = vi.fn()
      const onSelectCollectionItem = vi.fn()
      const onReorderImages = vi.fn().mockResolvedValue(undefined)
      const onCollectionImageRenewed = vi.fn()
      const onViewerError = vi.fn()
      const images = [
        makeImage({ id: 21, name: 'Frontal' }),
        makeImage({ id: 22, name: 'Lateral' }),
      ]
      const detail = makeCollection({ id: 9, type: 'sequence', images, description: 'Two views' })
      renderPage({
        selectedCollectionId: 9,
        detail,
        onOpenImage,
        selectedCollectionItemId: 22,
        onSelectCollectionItem,
        onReorderImages,
        onCollectionImageRenewed,
        onViewerError,
      })

      expect(screen.getByTestId('collection-detail')).toBeInTheDocument()
      const crumb = screen.getByTestId('collection-breadcrumb')
      expect(within(crumb).getByText('Skull comparison')).toBeInTheDocument()
      expect(within(crumb).getByText('(2 images)')).toBeInTheDocument()
      expect(screen.getByText('Two views')).toBeInTheDocument()
      expect(screen.getByTestId('sequence-collection-viewer')).toBeInTheDocument()
      // The member list / coming-soon alert only remain for synchronized.
      expect(screen.queryByText('1. Frontal')).not.toBeInTheDocument()
      // No view-controls slot — only synchronized details host one (#1683).
      expect(screen.queryByTestId('synchronized-viewer-actions')).not.toBeInTheDocument()

      const props = sequenceViewerProps.current!
      expect(props.collection).toBe(detail)
      expect(props.itemId).toBe(22)
      ;(props.onSelectItem as (id: number) => void)(21)
      expect(onSelectCollectionItem).toHaveBeenCalledWith(21)
      ;(props.onOpenImage as (img: unknown) => void)(images[0])
      expect(onOpenImage).toHaveBeenCalledWith(images[0])
      // Reorder moved off the viewer into the Manage dialog (#1566).
      expect(props.onReorder).toBeUndefined()
      // Hidden collections pass the filmstrip desaturation flag through.
      expect(props.hidden).toBe(false)
      ;(props.onImageRenewed as (img: unknown) => void)({ id: 21 })
      expect(onCollectionImageRenewed).toHaveBeenCalledWith(9, { id: 21 })
      ;(props.onError as (m: string) => void)('boom')
      expect(onViewerError).toHaveBeenCalledWith('boom')
    })

    it("resolves memberInfoNames from each member's filed-category path (#1862)", () => {
      // Parent restricts programs {2,3}; the filed child narrows to {3} and
      // adds group {6} — the drawer names must follow the same intersection
      // semantics as the browse breadcrumb.
      const group = {
        id: 6,
        name: 'Cohort B',
        description: null,
        createdByUserId: null,
        memberIds: [],
        instructorIds: [],
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      }
      const categories = [
        makeCategory({
          id: 4,
          label: 'Program-restricted parent',
          programIds: [2, 3],
          children: [
            makeCategory({
              id: 5,
              label: 'Filed leaf',
              parentId: 4,
              programIds: [3],
              groupIds: [6],
            }),
          ],
        }),
      ]
      const images = [
        makeImage({ id: 21, name: 'Filed member', categoryId: 5 }),
        makeImage({ id: 22, name: 'Unfiled member', categoryId: null }),
        // Filed into a category absent from the caller's tree → no names.
        makeImage({ id: 23, name: 'Hidden member', categoryId: 77 }),
      ]
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'sequence', images }),
        categories,
        programs: [
          { id: 2, name: 'Dental' },
          { id: 3, name: 'Radiography' },
        ],
        groups: [group],
      })

      const names = sequenceViewerProps.current!.memberInfoNames as Map<
        number,
        { programNames: string[]; groupNames: string[] }
      >
      expect(names.get(21)).toEqual({ programNames: ['Radiography'], groupNames: ['Cohort B'] })
      expect(names.get(22)).toEqual({ programNames: [], groupNames: [] })
      expect(names.get(23)).toEqual({ programNames: [], groupNames: [] })
    })

    it('passes memberInfoNames to the synchronized viewer too (#1862)', () => {
      const images = [makeImage({ id: 21, categoryId: 5 }), makeImage({ id: 22, categoryId: 5 })]
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'synchronized', images }),
        categories: [makeCategory({ id: 5, label: 'Filed', programIds: [3] })],
        programs: [{ id: 3, name: 'Radiography' }],
      })
      const names = synchronizedViewerProps.current!.memberInfoNames as Map<
        number,
        { programNames: string[]; groupNames: string[] }
      >
      expect(names.get(21)).toEqual({ programNames: ['Radiography'], groupNames: [] })
      expect(names.get(22)).toEqual({ programNames: ['Radiography'], groupNames: [] })
    })

    it('forwards the annotation gate and shared draft handle to the sequence viewer (#1863)', () => {
      const draftRef = { current: null }
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'sequence' }),
        canAnnotateImages: true,
        canvasDraftRef: draftRef,
      })
      expect(sequenceViewerProps.current!.canEditContent).toBe(true)
      expect(sequenceViewerProps.current!.canvasDraftRef).toBe(draftRef)
    })

    it('defaults the sequence viewer to read-only without the annotation gate (#1863)', () => {
      renderPage({ selectedCollectionId: 9, detail: makeCollection({ id: 9, type: 'sequence' }) })
      expect(sequenceViewerProps.current!.canEditContent).toBe(false)
    })

    it('still mounts the viewer when a synchronized collection has no images', () => {
      renderPage({ selectedCollectionId: 9, detail: makeCollection({ id: 9, images: [] }) })
      // The empty-state fallback itself is covered by the viewer's own tests.
      expect(screen.getByTestId('synchronized-collection-viewer')).toBeInTheDocument()
    })

    it('navigates to the Browse root from the breadcrumb Home link (#1559)', () => {
      const onNavigateCategory = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9 }),
        onNavigateCategory,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Home' }))
      expect(onNavigateCategory).toHaveBeenCalledWith([])
    })

    it('gates the detail Edit button on API permissions', () => {
      // Staff can't file, so a read-only collection gives them no Edit (#1567:
      // admins/instructors do see it — the picker is their filing path).
      renderPage({
        currentUser: STAFF,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        }),
      })
      expect(screen.queryByRole('button', { name: 'Edit collection' })).not.toBeInTheDocument()
      // Delete lives only inside the edit dialog (#1554), never on the header.
      expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    })

    it('edits the open collection without refetching it', async () => {
      const user = userEvent.setup()
      const loadCollection = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, name: 'Open one' }),
        loadCollection,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      expect(await screen.findByText('Edit Collection')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Open one')).toBeInTheDocument()
      expect(loadCollection).not.toHaveBeenCalled()
    })
  })

  describe('ownership and transfer (#1419)', () => {
    const self = { kind: 'user', userId: INSTRUCTOR.id, name: INSTRUCTOR.name } as const
    const peer = { kind: 'user', userId: STUDENT.id, name: 'Sam Student', role: 'student' } as const
    const program = { kind: 'program', programId: INSTRUCTOR.id, name: 'Radiography' } as const

    it.each(['sequence', 'synchronized'] as const)(
      'identifies a legacy restricted Personal %s in the All inventory without offering transfer',
      (type) => {
        renderPage({
          domainsEnabled: true,
          currentUser: INSTRUCTOR,
          filters: { ...DEFAULT_COLLECTION_FILTERS, domain: 'all' },
          selectedCollectionId: 9,
          detail: makeCollection({
            id: 9,
            type,
            categoryId: null,
            owners: [self],
            visibility: 'restricted',
            programIds: [1],
            permissions: { ...makeCollection().permissions, canTransfer: true },
          }),
        })
        const line = screen.getByText(/owned by/)
        expect(line).toHaveTextContent('Personal Collection owned by You')
        expect(within(line).queryByText(self.name)).toBeNull()
        expect(screen.queryByRole('button', { name: 'Manage owners' })).toBeNull()
      },
    )

    it('keeps a filed collection managed by You even when its breadcrumb path is unavailable', () => {
      renderPage({
        domainsEnabled: true,
        currentUser: INSTRUCTOR,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          categoryId: 20,
          owners: [self],
          visibility: 'public',
          permissions: { ...makeCollection().permissions, canTransfer: true },
        }),
      })
      expect(screen.getByText(/Managed by/)).toHaveTextContent('Managed by You')
      expect(screen.queryByText('Personal Collection')).toBeNull()
      expect(screen.getByRole('button', { name: 'Manage owners' })).toBeEnabled()
    })

    it.each([
      { owners: [peer], expected: 'owned by Sam Student' },
      { owners: [self, peer], expected: 'owned by Instructor, Sam Student' },
      { owners: [program], expected: 'owned by program Radiography' },
      { owners: [], expected: '· No owner' },
    ])('keeps the Personal owner line accurate: $expected', ({ owners, expected }) => {
      renderPage({
        domainsEnabled: true,
        currentUser: INSTRUCTOR,
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, categoryId: null, owners, visibility: 'public' }),
      })
      const line = screen.getByText('Personal Collection').closest('p')!
      expect(line).toHaveTextContent(`Personal Collection ${expected}`)
      expect(within(line).queryByText('You')).toBeNull()
      if (owners.some((owner) => owner === peer)) {
        expect(within(line).getByLabelText('Student')).toBeVisible()
      }
    })

    it('shows a Managed by program hint for program-owned collections', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          owners: [{ kind: 'program', programId: 1, name: 'Radiography' }],
        }),
      })
      expect(screen.getByText(/Managed by program Radiography/)).toBeInTheDocument()
    })

    it('shows Managed by for user-owned collections too, with the transfer icon (#1567)', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          owners: [
            { kind: 'user', userId: 7, name: 'Ada Lovelace' },
            { kind: 'user', userId: 8, name: 'Grace Hopper' },
          ],
          permissions: {
            canEdit: true,
            canDelete: true,
            canChangeScope: true,
            canTransfer: true,
            canHide: true,
          },
        }),
      })
      expect(screen.getByText(/Managed by/)).toHaveTextContent(
        'Managed by Ada Lovelace, Grace Hopper',
      )
      // The owners affordance is the transfer-horizontal glyph, not a pencil.
      const ownersBtn = screen.getByRole('button', { name: 'Manage owners' })
      expect(within(ownersBtn).getByTestId('SwapHorizIcon')).toBeInTheDocument()
    })

    it('prefixes the student owner name in the Managed by line with the badge', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          studentCurated: true,
          owners: [
            { kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' },
            { kind: 'user', userId: 8, name: 'Sam Student', role: 'student' },
          ],
        }),
      })
      // Only the student co-owner carries the disc — Ada's name stays bare.
      const ownerLine = screen.getByText(/Managed by/)
      const badge = within(ownerLine).getByLabelText('Student')
      // The disc is an inline prefix: a space then the name text node
      // follow it (the space keeps the accessible name "Student Sam").
      expect(badge.nextSibling?.textContent).toBe(' ')
      expect(badge.nextSibling?.nextSibling?.textContent).toBe('Sam Student')
      expect(within(ownerLine).getByText('Ada Lovelace')).toBeInTheDocument()
    })

    it('keeps the badge on the student owner name on a restricted detail', () => {
      renderPage({
        selectedCollectionId: 9,
        programs: [{ id: 1, name: 'Radiography' }],
        detail: makeCollection({
          id: 9,
          visibility: 'restricted',
          programIds: [1],
          studentCurated: true,
          owners: [{ kind: 'user', userId: 8, name: 'Sam Student', role: 'student' }],
        }),
      })
      // The cue suppresses itself on a scoped restricted collection; the
      // disc lives beside the owner name in the "Managed by" line.
      expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
      const ownerLine = screen.getByText(/Managed by/)
      const badge = within(ownerLine).getByLabelText('Student')
      expect(badge.nextSibling?.textContent).toBe(' ')
      expect(badge.nextSibling?.nextSibling?.textContent).toBe('Sam Student')
    })

    it('omits the name badge for staff-curated collections', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          studentCurated: false,
          owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'staff' }],
        }),
      })
      expect(screen.getByText(/Managed by/)).toHaveTextContent('Managed by Ada Lovelace')
      expect(screen.queryByLabelText('Student')).not.toBeInTheDocument()
    })

    it('shows program and group restriction chips on a restricted detail', () => {
      renderPage({
        selectedCollectionId: 9,
        programs: [{ id: 1, name: 'Radiography' }],
        groups: [
          {
            id: 4,
            name: 'Cohort A',
            description: null,
            createdByUserId: null,
            memberIds: [],
            instructorIds: [],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
        detail: makeCollection({
          id: 9,
          visibility: 'restricted',
          hidden: false,
          programIds: [1, 99],
          groupIds: [4],
        }),
      })
      const chips = screen.getAllByTestId('detail-program-chip')
      expect(chips.map((c) => c.textContent)).toEqual(['Radiography', 'Program 99'])
      expect(screen.getByTestId('detail-group-chip')).toHaveTextContent('Cohort A')
      // Chips sit on the breadcrumb row to the left of the action buttons —
      // the View Images header convention (#1567).
      const manage = screen.getByRole('button', { name: 'Manage Images' })
      expect(
        chips[0].compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it("renders the filed category's restriction scope as dimmed inherited chips (#1567)", () => {
      renderPage({
        selectedCollectionId: 9,
        categories: [makeCategory({ id: 5, label: 'Histology', programIds: [2], groupIds: [6] })],
        programs: [
          { id: 1, name: 'Radiography' },
          { id: 2, name: 'Dental' },
        ],
        groups: [
          {
            id: 6,
            name: 'Cohort B',
            description: null,
            createdByUserId: null,
            memberIds: [],
            instructorIds: [],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
        detail: makeCollection({
          id: 9,
          visibility: 'restricted',
          programIds: [1],
          groupIds: [],
          categoryId: 5,
        }),
      })
      const programs = screen.getAllByTestId('detail-program-chip')
      expect(programs.map((c) => c.textContent)).toEqual(['Radiography', 'Dental'])
      expect(programs[1]).toHaveStyle({ opacity: 0.6 })
      expect(programs[0]).not.toHaveStyle({ opacity: 0.6 })
      const groups = screen.getAllByTestId('detail-group-chip')
      expect(groups.map((c) => c.textContent)).toEqual(['Cohort B'])
      expect(groups[0]).toHaveStyle({ opacity: 0.6 })
    })

    it('gates the detail owners pencil on canTransfer (#1567)', async () => {
      const user = userEvent.setup()
      const onTransfer = vi.fn().mockResolvedValue(undefined)
      const { unmount } = renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          permissions: { canEdit: true, canDelete: true, canTransfer: false, canHide: false },
        }),
        onTransfer,
      })
      expect(screen.queryByRole('button', { name: 'Manage owners' })).not.toBeInTheDocument()
      unmount()

      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: false },
        }),
        onTransfer,
      })
      // The pencil sits beside the owner name and opens the same Owners dialog.
      await user.click(screen.getByRole('button', { name: 'Manage owners' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByRole('heading', { name: 'Owners' })).toBeInTheDocument()
      // Nothing changed → confirm stays disabled; the affordance itself is what is gated here.
      expect(within(dialog).getByTestId('owners-confirm')).toBeDisabled()
    })

    it('keeps the owners affordance off cards — transfer lives on the detail view', () => {
      renderPage({
        collections: [
          makeCollectionSummary({
            id: 3,
            name: 'Ownable',
            permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: false },
          }),
        ],
      })
      // Even a canTransfer row renders no corner control — owners management
      // happens via the detail header (or the manage table's row menu).
      expect(screen.queryByRole('button', { name: /Manage owners/ })).not.toBeInTheDocument()
    })
  })

  describe('browse integration (#1529)', () => {
    it('renders the filed category path in the detail breadcrumb (#1559)', () => {
      const onNavigateCategory = vi.fn()
      const hematology = makeCategory({ id: 10, label: 'Hematology' })
      const mlsc = makeCategory({ id: 20, label: 'MLSC-3200' })
      mlsc.children = [hematology]
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, categoryId: 10 }),
        categories: [mlsc],
        onNavigateCategory,
      })

      const crumb = screen.getByTestId('collection-breadcrumb')
      expect(within(crumb).getByRole('button', { name: 'Home' })).toBeInTheDocument()
      for (const label of ['MLSC-3200', 'Hematology']) {
        expect(within(crumb).getByRole('button', { name: label })).toBeInTheDocument()
      }
      // The collection itself is terminal text, not a link.
      expect(within(crumb).getByText('Skull comparison')).toBeInTheDocument()

      fireEvent.click(within(crumb).getByRole('button', { name: 'MLSC-3200' }))
      expect(onNavigateCategory).toHaveBeenCalledWith([mlsc])
    })

    it('collapses leading categories behind a "…" crumb like the image view', () => {
      const onNavigateCategory = vi.fn()
      const hematology = makeCategory({ id: 10, label: 'Hematology' })
      const mlsc = makeCategory({ id: 20, label: 'MLSC-3200' })
      const lab3 = makeCategory({ id: 30, label: 'Lab 3' })
      mlsc.children = [lab3]
      hematology.children = [mlsc]
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, categoryId: 30 }),
        categories: [hematology],
        onNavigateCategory,
      })

      const crumb = screen.getByTestId('collection-breadcrumb')
      // Only the last category survives; the rest collapse into the "…" crumb
      // listing them in a tooltip (same contract as the image breadcrumb).
      // role="img" gives the crumb an accessible name — a bare paragraph
      // cannot carry the aria-label.
      expect(
        within(crumb).getByRole('img', {
          name: 'Skipped categories: Hematology / MLSC-3200',
        }),
      ).toBeInTheDocument()
      expect(within(crumb).queryByRole('button', { name: 'Hematology' })).not.toBeInTheDocument()
      expect(within(crumb).queryByRole('button', { name: 'MLSC-3200' })).not.toBeInTheDocument()

      // The surviving crumb still navigates to its full slice of the path.
      fireEvent.click(within(crumb).getByRole('button', { name: 'Lab 3' }))
      expect(onNavigateCategory).toHaveBeenCalledWith([hematology, mlsc, lab3])
    })

    it('renders just Home for an unfiled collection', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, categoryId: null }),
        categories: [makeCategory({ id: 10, label: 'Hematology' })],
      })
      const crumb = screen.getByTestId('collection-breadcrumb')
      expect(within(crumb).getByRole('button', { name: 'Home' })).toBeInTheDocument()
      expect(within(crumb).queryByRole('button', { name: 'Hematology' })).not.toBeInTheDocument()
    })

    it('carries no structure-verb overflow on the detail header — Move/convert/delete live in Manage structure (#2150 revert)', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, name: 'Filed one', categoryId: 10 }),
        collectionHomesEnabled: true,
        onMoveCollection: vi.fn(),
      })
      expect(
        screen.queryByRole('button', { name: 'More collection actions' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Move collection' })).not.toBeInTheDocument()
      expect(screen.queryByRole('menuitem', { name: 'Delete collection' })).not.toBeInTheDocument()
    })

    it('offers Move on list cards for instructors and calls onMoveCollection', async () => {
      const user = userEvent.setup()
      const onMoveCollection = vi.fn()
      const collection = makeCollectionSummary({ id: 7, name: 'Lab 2' })
      renderPage({ currentUser: INSTRUCTOR, collections: [collection], onMoveCollection })
      await user.click(screen.getByRole('button', { name: 'Move Lab 2 to a category' }))
      expect(onMoveCollection).toHaveBeenCalledWith(collection)
    })

    it('omits the card Move affordance when onMoveCollection is not provided', () => {
      renderPage({ collections: [makeCollectionSummary({ id: 7, name: 'Lab 2' })] })
      expect(
        screen.queryByRole('button', { name: 'Move Lab 2 to a category' }),
      ).not.toBeInTheDocument()
    })

    it('shows the all-restricted notice when members exist but none are visible', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, images: [], memberCount: 3 }),
      })
      expect(screen.getByTestId('collection-all-restricted')).toHaveTextContent(
        'All images in this collection are currently restricted.',
      )
    })

    it('omits the all-restricted notice for a truly empty collection', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, images: [], memberCount: 0 }),
      })
      expect(screen.queryByTestId('collection-all-restricted')).not.toBeInTheDocument()
    })
  })

  describe('detail header actions (#1559)', () => {
    it('renders Manage in the actions and Edit as a breadcrumb pencil (#1567)', async () => {
      const user = userEvent.setup()
      const detail = makeCollection({ id: 9, type: 'sequence' })
      renderPage({ selectedCollectionId: 9, detail })
      await user.click(screen.getByRole('button', { name: 'Manage Images' }))
      expect(screen.getByTestId('collection-manage')).toBeInTheDocument()

      // The right-side Edit button is gone (#1567) — the pencil sits inside
      // the final breadcrumb item, like the Edit Category pattern, and opens
      // the Edit Collection dialog.
      expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
      const breadcrumb = screen.getByTestId('collection-breadcrumb')
      const pencil = within(breadcrumb).getByRole('button', { name: 'Edit collection' })
      await user.click(pencil)
      expect(await screen.findByText('Edit Collection')).toBeInTheDocument()

      // Synchronized collections get the same surface.
      renderPage({
        selectedCollectionId: 10,
        detail: makeCollection({ id: 10, type: 'synchronized' }),
      })
      expect(screen.getAllByRole('button', { name: 'Manage Images' }).length).toBeGreaterThan(0)
    })

    it('opens the member manager once for a manage request and consumes it (#2099)', async () => {
      const onManageRequestConsumed = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'sequence' }),
        manageRequestId: 9,
        onManageRequestConsumed,
      })

      // Consumption happens in an effect, not during render (#2123 review).
      await waitFor(() => expect(screen.getByTestId('collection-manage')).toBeInTheDocument())
      expect(onManageRequestConsumed).toHaveBeenCalledTimes(1)
    })

    it('ignores a manage request for a different collection (#2099)', () => {
      const onManageRequestConsumed = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'sequence' }),
        manageRequestId: 42,
        onManageRequestConsumed,
      })

      expect(screen.queryByTestId('collection-manage')).not.toBeInTheDocument()
      expect(onManageRequestConsumed).not.toHaveBeenCalled()
    })

    it('consumes a manage request without opening the editor for read-only viewers (#2123 review)', () => {
      // A read-only instructor can stage membership changes but never save
      // them — land them on the detail view instead of the member editor.
      const onManageRequestConsumed = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          type: 'sequence',
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        }),
        manageRequestId: 9,
        onManageRequestConsumed,
      })

      expect(screen.queryByTestId('collection-manage')).not.toBeInTheDocument()
      expect(onManageRequestConsumed).toHaveBeenCalledTimes(1)
    })

    it('wires the Manage dialog through the shared mutation handlers (#1566/#1567)', async () => {
      const user = userEvent.setup()
      const onReorderImages = vi.fn().mockResolvedValue(undefined)
      const onRequestCollectionImageSearch = vi.fn()
      const detail = makeCollection({ id: 9, type: 'sequence' })
      renderPage({
        selectedCollectionId: 9,
        detail,
        onReorderImages,
        onRequestCollectionImageSearch,
      })
      await user.click(screen.getByRole('button', { name: 'Manage Images' }))
      const props = manageDialogProps.current!
      expect(props.collection).toBe(detail)
      // Done commits the staged draft through the whole-replace handler.
      void (props.onSaveMembers as (ids: number[]) => Promise<unknown>)([22, 21])
      expect(onReorderImages).toHaveBeenCalledWith(9, [22, 21])
      // The + affordance hands search the dialog's staging channel.
      const stageAdd = vi.fn()
      ;(props.onAddImages as (stage: unknown) => void)(stageAdd)
      expect(onRequestCollectionImageSearch).toHaveBeenCalledWith(detail, stageAdd)
    })

    it('omits Manage for non-editors', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          type: 'sequence',
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        }),
      })
      expect(screen.queryByRole('button', { name: 'Manage Images' })).not.toBeInTheDocument()
    })

    it('hides upload/move/delete image actions from student co-owners (#2101)', async () => {
      // Home-capable sequence (instructor co-owner keeps eligibility) that
      // the signed-in student may EDIT — but image writes need staff. The
      // header carries no upload button at all (#2150 follow-up) — intake
      // lives in the Manage dialog, which must not offer it either.
      const user = userEvent.setup()
      const detail = makeCollection({
        id: 9,
        type: 'sequence',
        visibility: 'public',
        owners: [
          { kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' },
          { kind: 'user', userId: 2, name: 'Student', role: 'student' },
        ],
      })
      renderPage({
        selectedCollectionId: 9,
        detail,
        currentUser: STUDENT,
        collectionHomesEnabled: true,
        onRequestCollectionUpload: vi.fn(),
      })

      await user.click(screen.getByRole('button', { name: 'Manage Images' }))
      const props = manageDialogProps.current!
      expect(props.onUploadImages).toBeUndefined()
      expect(props.onMoveImage).toBeUndefined()
      expect(props.onDeleteImage).toBeUndefined()
    })

    it('only offers linked membership for a Public Personal sequence', async () => {
      const detail = makeCollection({
        id: 9,
        type: 'sequence',
        categoryId: null,
        visibility: 'public',
      })
      renderPage({
        selectedCollectionId: 9,
        detail,
        currentUser: INSTRUCTOR,
        collectionHomesEnabled: true,
        domainsEnabled: true,
        onRequestCollectionUpload: vi.fn(),
        onMoveOriginals: vi.fn(),
      })
      expect(screen.queryByRole('button', { name: 'Upload images' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Manage Images' }))
      expect(manageDialogProps.current!.onUploadImages).toBeUndefined()
      expect(manageDialogProps.current!.onMoveOriginals).toBeUndefined()
      expect(manageDialogProps.current!.onMoveImage).toBeUndefined()
      expect(manageDialogProps.current!.onDeleteImage).toBeUndefined()
    })

    it('allows cleanup but not uploads for a legacy unfiled holder', () => {
      const detail = makeCollection({
        id: 9,
        type: 'sequence',
        categoryId: null,
        visibility: 'public',
        images: [makeImage({ homeCollectionId: 9 })],
      })
      renderPage({
        selectedCollectionId: 9,
        detail,
        currentUser: INSTRUCTOR,
        collectionHomesEnabled: true,
        domainsEnabled: true,
        onRequestCollectionUpload: vi.fn(),
      })
      expect(screen.queryByRole('button', { name: 'Upload images' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Manage Images' }))
      expect(manageDialogProps.current!.onUploadImages).toBeUndefined()
      expect(manageDialogProps.current!.onMoveImage).toBeDefined()
      expect(manageDialogProps.current!.onDeleteImage).toBeDefined()
    })

    it('withholds moves into a filed sequence the server excludes as a home', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          categoryId: 3,
          type: 'sequence',
          visibility: 'public',
          homeEligible: false,
        }),
        currentUser: INSTRUCTOR,
        collectionHomesEnabled: true,
        domainsEnabled: true,
        onMoveOriginals: vi.fn(),
      })
      fireEvent.click(screen.getByRole('button', { name: 'Manage Images' }))
      expect(manageDialogProps.current!.onMoveOriginals).toBeUndefined()
    })

    it('offers upload/move/delete image actions to instructor owners (#2101)', async () => {
      const user = userEvent.setup()
      const detail = makeCollection({ id: 9, type: 'sequence', visibility: 'public' })
      renderPage({
        selectedCollectionId: 9,
        detail,
        currentUser: INSTRUCTOR,
        collectionHomesEnabled: true,
        onRequestCollectionUpload: vi.fn(),
        onMoveOriginals: vi.fn(),
      })

      // Upload lives only inside Manage Images now — the detail header's
      // actions are Graph View (synchronized) + Manage Images.
      expect(screen.queryByRole('button', { name: 'Upload Images' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Manage Images' }))
      const props = manageDialogProps.current!
      expect(props.onUploadImages).toBeDefined()
      expect(props.onMoveOriginals).toBeDefined()
      expect(props.onMoveImage).toBeDefined()
      expect(props.onDeleteImage).toBeDefined()
    })

    it('renders the Graph View button before Manage on a synchronized detail (#1630)', async () => {
      const detail = makeCollection({
        id: 9,
        type: 'synchronized',
        permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
      })
      renderPage({ selectedCollectionId: 9, detail })
      // Graph View is a visible header button again (#2150 revert) — no
      // upload on synchronized, so it precedes the contained Manage action.
      const graph = screen.getByTestId('collection-graph-open')
      const manage = screen.getByRole('button', { name: 'Manage Images' })
      expect(graph.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(
        screen.queryByRole('button', { name: 'More collection actions' }),
      ).not.toBeInTheDocument()

      fireEvent.click(graph)
      expect(await screen.findByTestId('collection-graph-dialog')).toBeInTheDocument()
      expect(collectionGraphDialogProps.current?.collectionId).toBe(9)
    })

    it('routes the sequence Graph View through the viewer panel Links tab (#1630)', async () => {
      const detail = makeCollection({ id: 9, type: 'sequence' })
      renderPage({ selectedCollectionId: 9, detail })
      // No header button — the sequence viewer carries it in its Links tab.
      expect(screen.queryByTestId('collection-graph-open')).not.toBeInTheDocument()
      expect(sequenceViewerProps.current?.onOpenGraph).toEqual(expect.any(Function))
      act(() => (sequenceViewerProps.current!.onOpenGraph as () => void)())
      expect(await screen.findByTestId('collection-graph-dialog')).toBeInTheDocument()
      expect(collectionGraphDialogProps.current?.collectionId).toBe(9)
    })

    it('closes the graph dialog when the detail collection changes (#1638)', async () => {
      const detail9 = makeCollection({ id: 9, type: 'sequence' })
      const detail5 = makeCollection({ id: 5, type: 'sequence' })
      const { rerender } = renderPage({ selectedCollectionId: 9, detail: detail9 })
      act(() => (sequenceViewerProps.current!.onOpenGraph as () => void)())
      expect(await screen.findByTestId('collection-graph-dialog')).toBeInTheDocument()

      const rerenderWith = (overrides: Partial<CollectionsPageProps>) => {
        const props = makeProps(overrides)
        rerender(
          <AuthContext.Provider value={makeAuth(props.currentUser ?? ADMIN)}>
            <CollectionsPage {...props} />
          </AuthContext.Provider>,
        )
      }
      rerenderWith({ selectedCollectionId: 5, detail: detail5 })
      expect(screen.queryByTestId('collection-graph-dialog')).not.toBeInTheDocument()

      // Coming back does not resurrect it without another click.
      rerenderWith({ selectedCollectionId: 9, detail: detail9 })
      expect(screen.queryByTestId('collection-graph-dialog')).not.toBeInTheDocument()
    })

    it('shows Graph View to a student even with no manage/hide rights (#1630)', () => {
      renderPage({
        currentUser: STUDENT,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          type: 'synchronized',
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
        }),
      })
      expect(screen.getByTestId('collection-graph-open')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Manage Images' })).not.toBeInTheDocument()
    })

    it('carries no ⋮ overflow on the synchronized detail header either (#2150 revert)', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, type: 'synchronized', categoryId: 10 }),
        collectionHomesEnabled: true,
      })
      // Graph View is the only non-edit action — no overflow trigger exists.
      expect(screen.getByRole('button', { name: 'Graph View' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'More collection actions' }),
      ).not.toBeInTheDocument()
    })

    it('keeps the actions on the breadcrumb row and the cue above the description (#1564)', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, visibility: 'private', description: 'Two views' }),
      })
      const crumb = screen.getByTestId('collection-breadcrumb')
      const manage = screen.getByRole('button', { name: 'Manage Images' })
      // Breadcrumb precedes the action buttons in the shared top row…
      expect(crumb.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const visChip = screen.getByTestId('access-cue')
      const description = screen.getByText('Two views')
      // …and the cue sits before the description on the second row (the
      // type pill is gone — the collection type is the viewer's business).
      expect(
        visChip.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        manage.compareDocumentPosition(visChip) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('renders no access cue on a public collection detail — no restriction of its own (#1979)', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({ id: 9, visibility: 'public' }),
      })
      expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
    })

    it('shows Hidden only once and confirms the audience before showing a collection', async () => {
      const user = userEvent.setup()
      const onToggleHidden = vi.fn().mockResolvedValue(undefined)
      renderPage({
        onToggleHidden,
        domainsEnabled: true,
        categories: [makeCategory({ id: 10, label: 'Architecture', programIds: [1, 2] })],
        programs: [
          { id: 1, name: 'Digital Design' },
          { id: 2, name: 'Photography' },
        ],
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          categoryId: 10,
          name: 'Course lab',
          type: 'sequence',
          // Hidden is stored over the audience (Public or Restricted) —
          // a private row is never hidden (epic #1975 §11).
          visibility: 'public',
          hidden: true,
          permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
        }),
      })
      expect(screen.queryByTestId('access-cue')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Hidden' }))
      await user.click(screen.getByRole('menuitem', { name: 'Show collection' }))
      const dialog = await screen.findByRole('dialog', { name: 'Show Course Collection?' })
      expect(dialog).toHaveTextContent('Course lab')
      expect(dialog).toHaveTextContent('Architecture · Program')
      expect(dialog).toHaveTextContent('Digital Design')
      expect(dialog).toHaveTextContent('Photography')
      expect(dialog).not.toHaveTextContent('all programs')
      expect(onToggleHidden).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(dialog).not.toBeInTheDocument())
      expect(onToggleHidden).not.toHaveBeenCalled()
      // The action buttons greyscale like the hidden image view's controls.
      expect(screen.getByRole('button', { name: 'Manage Images' })).toHaveStyle({
        filter: 'grayscale(1)',
      })
      expect(screen.getByRole('button', { name: 'Edit collection' })).toHaveStyle({
        filter: 'grayscale(1)',
      })
      // …and the flag reaches the viewer so the filmstrip desaturates too.
      expect(sequenceViewerProps.current?.hidden).toBe(true)
    })

    it('desaturates when the filed category is hidden', () => {
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          type: 'sequence',
          categoryId: 11,
          visibility: 'public',
          permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
        }),
        categories: [
          makeCategory({
            id: 10,
            label: 'Italian',
            status: 'hidden',
            children: [makeCategory({ id: 11, label: 'Gothic', parentId: 10 })],
          }),
        ],
      })
      expect(
        screen.getByRole('button', { name: 'Collection visibility: Hidden by Category' }),
      ).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Manage Images' })).toHaveStyle({
        filter: 'grayscale(1)',
      })
      expect(screen.getByRole('button', { name: 'Edit collection' })).toHaveStyle({
        filter: 'grayscale(1)',
      })
      // …and the flag reaches the viewer so the filmstrip desaturates too.
      expect(sequenceViewerProps.current?.hidden).toBe(true)
    })

    it('carries the visibility state trigger in the detail header (#2147/#2150)', async () => {
      const user = userEvent.setup()
      const onToggleHidden = vi.fn().mockResolvedValue(undefined)
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          // Public — Private can never pair with hidden, so it greys the
          // trigger (#2028).
          visibility: 'public',
          permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
        }),
        onToggleHidden,
      })
      // The state trigger reports Visible and offers "Hide collection" —
      // the verb rides the menu, not the header.
      const trigger = screen.getByRole('button', { name: 'Collection visibility: Visible' })
      await user.click(trigger)
      await user.click(await screen.findByRole('menuitem', { name: 'Hide collection' }))
      await waitFor(() => expect(onToggleHidden).toHaveBeenCalled())
    })

    it('calls onToggleHidden from the table visibility switch', async () => {
      const user = userEvent.setup()
      const onToggleHidden = vi.fn().mockResolvedValue(undefined)
      const row = makeCollectionSummary({
        id: 9,
        name: 'Row',
        permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
      })
      renderPage({ collections: [row], onToggleHidden })
      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      await user.click(await screen.findByRole('switch', { name: 'Visibility for Row' }))
      await waitFor(() => expect(onToggleHidden).toHaveBeenCalledWith(row))
    })

    it('surfaces a hide/show failure through onViewerError', async () => {
      const user = userEvent.setup()
      const onToggleHidden = vi.fn().mockRejectedValue(new Error('conflict'))
      const onViewerError = vi.fn()
      renderPage({
        collections: [
          makeCollectionSummary({
            id: 9,
            name: 'Row',
            permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
          }),
        ],
        onToggleHidden,
        onViewerError,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Table view' }))
      await user.click(await screen.findByRole('switch', { name: 'Visibility for Row' }))
      await waitFor(() =>
        expect(onViewerError).toHaveBeenCalledWith('Failed to update the collection.'),
      )
    })

    it('turns a category change in the edit dialog into a move (#1566)', async () => {
      const user = userEvent.setup()
      const onUpdate = vi
        .fn()
        .mockResolvedValue(makeCollection({ id: 9, name: 'Lab 2', categoryId: 10 }))
      const onMoveCollectionToCategory = vi.fn().mockResolvedValue(undefined)
      const detail = makeCollection({
        id: 9,
        name: 'Lab 2',
        categoryId: 10,
        // A filed collection can't be Private — and Private would lock the
        // category picker (#1982). File it as Public.
        visibility: 'public',
        permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
      })
      renderPage({
        selectedCollectionId: 9,
        detail,
        categories: [
          makeCategory({ id: 10, label: 'Histology' }),
          makeCategory({ id: 20, label: 'Epithelium', parentId: 10 }),
        ],
        onUpdate,
        onMoveCollectionToCategory,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Epithelium/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onMoveCollectionToCategory).toHaveBeenCalled())
      const [movedCollection, targetId] = onMoveCollectionToCategory.mock.calls[0]
      expect(movedCollection.id).toBe(9)
      expect(targetId).toBe(20)
    })

    it('keeps the editor open when the category move fails (#1567)', async () => {
      const user = userEvent.setup()
      // The move op resolves with the caught API error on failure; the page
      // rethrows it so the dialog keeps the real message.
      const onMoveCollectionToCategory = vi
        .fn()
        .mockResolvedValue(new ApiError(403, 'Move denied by server'))
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          categoryId: 10,
          visibility: 'public',
          permissions: { canEdit: true, canDelete: true, canTransfer: true, canHide: true },
        }),
        categories: [
          makeCategory({ id: 10, label: 'Histology' }),
          makeCategory({ id: 20, label: 'Epithelium', parentId: 10 }),
        ],
        onMoveCollectionToCategory,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Epithelium/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      // The dialog stays open with the server's message — a closed dialog
      // would read as a successful save even though the move op's snackbar
      // said otherwise.
      expect(await screen.findByText('Move denied by server')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    })

    it('hides before unfiling when one save makes a filed collection Private (#1982)', async () => {
      const user = userEvent.setup()
      // Shield order (review): hidden gates the same students the category
      // gate did, so it must precede the unfile — no intermediate state is
      // Public, unfiled and ungated. The move snackbar is suppressed: its
      // category-only Undo could never refile a Private collection.
      // Restricted baseline on purpose: the shield must carry the RECORD's
      // scope — the emptied Private picks would PATCH program_ids [] and
      // trip the Restricted 422 (review round 2).
      const baseline = makeCollection({
        id: 9,
        name: 'Baseline name',
        categoryId: 10,
        visibility: 'restricted',
        programIds: [1],
        groupIds: [4],
        hidden: false,
        version: 3,
        permissions: {
          canEdit: true,
          canDelete: true,
          canTransfer: true,
          canHide: true,
          canChangeScope: true,
        },
      })
      const shielded = { ...baseline, hidden: true, version: 4 }
      const moved = { ...shielded, categoryId: null, version: 5 }
      const unhid = { ...moved, visibility: 'private' as const, hidden: false, version: 6 }
      const onUpdate = vi.fn().mockResolvedValueOnce(shielded).mockResolvedValueOnce(unhid)
      const onMoveCollectionToCategory = vi.fn().mockResolvedValue(moved)
      renderPage({
        selectedCollectionId: 9,
        detail: baseline,
        categories: [makeCategory({ id: 10, label: 'Histology' })],
        programs: [{ id: 1, name: 'Radiography' }],
        groups: [
          {
            id: 4,
            name: 'Cohort A',
            description: null,
            createdByUserId: null,
            memberIds: [],
            instructorIds: [],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
        onUpdate,
        onMoveCollectionToCategory,
        accessLevelsEnabled: true,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      const nameField = await screen.findByRole('textbox', { name: 'Collection name' })
      await user.clear(nameField)
      await user.type(nameField, 'Draft rename')
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /None\. Access in Collections/ }))
      await user.click(await screen.findByRole('radio', { name: /^Private/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
      // 1. Shield: hidden while still Restricted + filed, scope and metadata
      // from the record — not the emptied Private picks (`program_ids: []`
      // 422s) or draft edits that belong to the final update.
      expect(onUpdate.mock.calls[0][1]).toMatchObject({
        name: 'Baseline name',
        hidden: true,
        visibility: 'restricted',
        programIds: [1],
        groupIds: [4],
      })
      // 2. Silent unfile — no snackbar whose Undo would 422 on refile.
      expect(onMoveCollectionToCategory).toHaveBeenCalledWith(
        expect.objectContaining({ id: 9 }),
        null,
        { snackbar: false },
      )
      // 3. Private + unhide + the draft rename on the moved record's fresh
      // version — edits publish here, not in the shield.
      expect(onUpdate.mock.calls[1][1]).toMatchObject({
        name: 'Draft rename',
        visibility: 'private',
        hidden: false,
      })
      expect(onUpdate.mock.calls[1][2]).toBe(5)
      expect(
        onUpdate.mock.invocationCallOrder[0] <
          onMoveCollectionToCategory.mock.invocationCallOrder[0] &&
          onMoveCollectionToCategory.mock.invocationCallOrder[0] <
            onUpdate.mock.invocationCallOrder[1],
      ).toBe(true)
    })

    it('never hides or unfiles a filed program-only collection when the Private PATCH must fail (#2126 review)', async () => {
      const user = userEvent.setup()
      // A program-owned-only collection can never be Private (Private is
      // owners-only). The hide-first/unfile prequel must not run — the save
      // surfaces the visibility PATCH's own rejection instead.
      const baseline = makeCollection({
        id: 9,
        name: 'Program set',
        categoryId: 10,
        visibility: 'public',
        hidden: false,
        version: 3,
        owners: [{ kind: 'program', programId: 1, name: 'Radiography' }],
        permissions: {
          canEdit: true,
          canDelete: true,
          canTransfer: true,
          canHide: true,
          canChangeScope: true,
        },
      })
      const onUpdate = vi
        .fn()
        .mockRejectedValue(new ApiError(422, 'Private collections require a user owner'))
      const onMoveCollectionToCategory = vi.fn()
      renderPage({
        selectedCollectionId: 9,
        detail: baseline,
        categories: [makeCategory({ id: 10, label: 'Histology' })],
        onUpdate,
        onMoveCollectionToCategory,
        accessLevelsEnabled: true,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      // Legacy mode (homes off): None frees the filed lockout, so Private is
      // pickable — the guard, not the dialog, is what protects this save.
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /None\. Access in Collections/ }))
      await user.click(await screen.findByRole('radio', { name: /^Private/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      // Exactly one PATCH — the real update, which rejects — and no move.
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
      expect(onUpdate.mock.calls[0][1]).toMatchObject({
        visibility: 'private',
        hidden: false,
      })
      expect(onMoveCollectionToCategory).not.toHaveBeenCalled()
      expect(
        await screen.findByText(/Private collections require a user owner/),
      ).toBeInTheDocument()
    })

    it.each([true, false])(
      'only shows in the confirmed destination (move succeeds: %s)',
      async (succeeds) => {
        const user = userEvent.setup()
        const detail = makeCollection({
          id: 9,
          name: 'Course lab',
          categoryId: 10,
          hidden: true,
          visibility: 'public',
          permissions: { canHide: true, canEdit: true, canDelete: false, canTransfer: false },
        })
        const moved = { ...detail, categoryId: 20, version: detail.version + 1 }
        const onMoveCollectionToCategory = vi
          .fn()
          .mockResolvedValue(succeeds ? moved : new Error('Move failed'))
        const onUpdate = vi
          .fn()
          .mockResolvedValue({ ...moved, hidden: false, version: moved.version + 1 })
        renderPage({
          currentUser: INSTRUCTOR,
          selectedCollectionId: 9,
          detail,
          domainsEnabled: true,
          collectionHomesEnabled: true,
          categories: [
            makeCategory({ id: 10, label: 'Old category' }),
            makeCategory({ id: 20, label: 'Studio', programIds: [2] }),
          ],
          programs: [{ id: 2, name: 'Photography' }],
          onUpdate,
          onMoveCollectionToCategory,
        })
        await user.click(screen.getByRole('button', { name: 'Edit collection' }))
        const editor = await screen.findByRole('dialog', { name: 'Edit Course Collection' })
        await user.click(within(editor).getByRole('combobox', { name: 'Category' }))
        await user.click(await screen.findByRole('option', { name: /Studio/ }))
        await user.click(
          within(editor).getByRole('button', { name: 'Collection visibility: Hidden' }),
        )
        await user.click(screen.getByRole('menuitem', { name: 'Show collection' }))
        await user.click(within(editor).getByRole('button', { name: 'Save' }))
        const confirm = await screen.findByRole('dialog', { name: 'Show Course Collection?' })
        expect(confirm).toHaveTextContent('Photography')
        expect(onMoveCollectionToCategory).not.toHaveBeenCalled()
        await user.click(within(confirm).getByRole('button', { name: 'Show' }))
        expect(onMoveCollectionToCategory).toHaveBeenCalledWith(
          expect.objectContaining({ hidden: true }),
          20,
          { snackbar: false },
        )
        if (succeeds) {
          await waitFor(() =>
            expect(onUpdate).toHaveBeenCalledWith(
              9,
              expect.objectContaining({ hidden: false }),
              moved.version,
              moved,
            ),
          )
        } else {
          await waitFor(() =>
            expect(within(editor).getByRole('button', { name: 'Save' })).toBeEnabled(),
          )
          expect(onUpdate).not.toHaveBeenCalled()
        }
      },
    )

    it('lets a filing-only curator refile a collection they cannot edit (#1567)', async () => {
      const user = userEvent.setup()
      const onUpdate = vi.fn()
      const onMoveCollectionToCategory = vi.fn().mockResolvedValue(true)
      const loadCollection = vi
        .fn()
        .mockResolvedValue(makeCollection({ id: 9, categoryId: 20, version: 5 }))
      const detail = makeCollection({
        id: 9,
        categoryId: 10,
        // canEdit is owner-scoped; an instructor may still file it. Public so
        // the picker isn't locked behind the Private level (#1982).
        visibility: 'public',
        permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: true },
      })
      renderPage({
        currentUser: INSTRUCTOR,
        selectedCollectionId: 9,
        detail,
        categories: [
          makeCategory({ id: 10, label: 'Histology' }),
          makeCategory({ id: 20, label: 'Epithelium', parentId: 10 }),
        ],
        loadCollection,
        onUpdate,
        onMoveCollectionToCategory,
      })

      // Edit is offered for filing even though metadata editing is not.
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      expect(await screen.findByText('File Collection')).toBeInTheDocument()
      expect(screen.getByLabelText('Collection name')).toBeDisabled()
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Epithelium/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(onMoveCollectionToCategory).toHaveBeenCalled())
      // No PATCH — a version-only body is a content write the backend 403s.
      expect(onUpdate).not.toHaveBeenCalled()
      const [movedCollection, targetId] = onMoveCollectionToCategory.mock.calls[0]
      expect(movedCollection.id).toBe(9)
      expect(targetId).toBe(20)
      // Filing skipped `update`, so the open detail is refetched directly —
      // otherwise the breadcrumb and next filing's version go stale.
      await waitFor(() => expect(loadCollection).toHaveBeenCalledWith(9))
    })

    it('retries a failed category move without replaying the PATCH (#1567)', async () => {
      const user = userEvent.setup()
      // PATCH bumps the version server-side; the first move then fails. On
      // retry the editor must not resend the PATCH at the old version — its
      // baseline advances to the saved record, so only the move replays.
      const patched = makeCollection({
        id: 9,
        name: 'Renamed',
        categoryId: 10,
        version: 5,
        // Match the dialog's seeded audience — a stale 'private' default
        // would diff as a second PATCH on retry (#1982).
        visibility: 'public',
      })
      const onUpdate = vi.fn().mockResolvedValue(patched)
      const onMoveCollectionToCategory = vi
        .fn()
        .mockResolvedValueOnce(new ApiError(503, 'move service down'))
        .mockResolvedValueOnce(true)
      const loadCollection = vi
        .fn()
        .mockResolvedValue(makeCollection({ id: 9, name: 'Renamed', categoryId: 20, version: 6 }))
      renderPage({
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          name: 'Old name',
          categoryId: 10,
          version: 4,
          visibility: 'public',
        }),
        categories: [
          makeCategory({ id: 10, label: 'Histology' }),
          makeCategory({ id: 20, label: 'Epithelium', parentId: 10 }),
        ],
        loadCollection,
        onUpdate,
        onMoveCollectionToCategory,
      })

      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      const nameField = await screen.findByDisplayValue('Old name')
      await user.clear(nameField)
      await user.type(nameField, 'Renamed')
      await user.click(await screen.findByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Epithelium/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      // Move failed → editor stays open (the snackbar carried the precise
      // message; the dialog's generic alert proves it didn't close).
      expect(await screen.findByText('Failed to update collection.')).toBeInTheDocument()
      expect(onUpdate).toHaveBeenCalledTimes(1)

      // Retry: baseline advanced to the PATCH result, so no second PATCH —
      // the move replays against the bumped version and the dialog closes.
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onMoveCollectionToCategory).toHaveBeenCalledTimes(2))
      expect(onUpdate).toHaveBeenCalledTimes(1)
      expect(onMoveCollectionToCategory.mock.calls[1][0]).toEqual(
        expect.objectContaining({ version: 5 }),
      )
      await waitFor(() => expect(screen.queryByText('Edit Collection')).not.toBeInTheDocument())
    })

    it('still PATCHes a hidden-only diff for a filing-only curator (#1567)', async () => {
      const user = userEvent.setup()
      const onUpdate = vi.fn().mockResolvedValue(makeCollection({ id: 9, hidden: true }))
      const onMoveCollectionToCategory = vi.fn()
      renderPage({
        currentUser: INSTRUCTOR,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          categoryId: 10,
          // Public keeps this a hidden-only diff — hiding a Private one
          // flips its audience to Public too (#1982).
          visibility: 'public',
          hidden: false,
          permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: true },
        }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
        onUpdate,
        onMoveCollectionToCategory,
      })
      await user.click(screen.getByRole('button', { name: 'Edit collection' }))
      // The header state trigger is the curatorial carve-out, clickable
      // without scope authority (#1982/#2028).
      await user.click(
        await screen.findByRole('button', { name: 'Collection visibility: Visible' }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Hide collection' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      // {hidden, version} rides the backend's curatorial hidden-only path.
      await waitFor(() => expect(onUpdate).toHaveBeenCalled())
      expect(onMoveCollectionToCategory).not.toHaveBeenCalled()
    })
  })

  describe('admin view-all opt-in (#1985)', () => {
    const chip = () => screen.queryByRole('button', { name: 'Admin view' })

    it('shows the opt-in chip to an admin only when the flag is on', () => {
      renderPage({ currentUser: ADMIN, accessLevelsEnabled: true })
      expect(chip()).toBeInTheDocument()
    })

    it('hides the opt-in chip for non-admins and with the flag off', () => {
      renderPage({ currentUser: INSTRUCTOR, accessLevelsEnabled: true })
      expect(chip()).not.toBeInTheDocument()
      renderPage({ currentUser: ADMIN, accessLevelsEnabled: false })
      expect(chip()).not.toBeInTheDocument()
    })

    it('toggles adminAccess through onFiltersChange', async () => {
      const user = userEvent.setup()
      const onFiltersChange = vi.fn()
      renderPage({ currentUser: ADMIN, accessLevelsEnabled: true, onFiltersChange })
      await user.click(chip()!)
      expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ adminAccess: true }))
    })

    it('banners an opened Private collection the admin does not own', () => {
      renderPage({
        currentUser: ADMIN,
        accessLevelsEnabled: true,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          visibility: 'private',
          owners: [{ kind: 'user', userId: 99, name: 'Morgan' }],
        }),
      })
      expect(
        screen.getByText('This collection is Private — only its owners can see it.'),
      ).toBeInTheDocument()
    })

    it('shows no banner on a Private collection the admin owns', () => {
      renderPage({
        currentUser: ADMIN,
        accessLevelsEnabled: true,
        selectedCollectionId: 9,
        detail: makeCollection({
          id: 9,
          visibility: 'private',
          owners: [{ kind: 'user', userId: ADMIN.id, name: ADMIN.name }],
        }),
      })
      expect(
        screen.queryByText('This collection is Private — only its owners can see it.'),
      ).not.toBeInTheDocument()
    })

    it('flags the graph fetch when the admin opt-in is on', async () => {
      renderPage({
        currentUser: ADMIN,
        accessLevelsEnabled: true,
        collections: [makeCollectionSummary({ id: 1 })],
        filters: { ...DEFAULT_COLLECTION_FILTERS, adminAccess: true },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Graph view' }))
      await waitFor(() =>
        expect(fetchCollectionsGraphMock).toHaveBeenCalledWith(1, undefined, true, undefined),
      )
    })
  })
})
