import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import { AuthContext, type AuthContextValue } from '../authContextValue'
import {
  matchesCollectionFilters,
  type CollectionListFilters,
  type CollectionSort,
} from '../useCollectionsData'
import type {
  Category,
  Collection,
  CollectionSummary,
  ImageItem,
  Program,
  Role,
  User,
} from '../types'
import CollectionsPage from './CollectionsPage'

const FIXED_AT = '2026-09-01T09:00:00Z'

const programs: Program[] = [
  { id: 1, name: 'Radiography', oidc_group: null, created_at: FIXED_AT, updated_at: FIXED_AT },
]

function makeUser(role: Role): User {
  return {
    id: 7,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role,
    active: true,
    program_ids: [1],
    program_names: ['Radiography'],
    group_ids: [],
    group_names: [],
  }
}

function makeAuth(user: User): AuthContextValue {
  return {
    currentUser: user,
    users: [],
    loading: false,
    login: async () => undefined,
    logout: () => undefined,
    addUser: () => undefined,
    deleteUser: () => undefined,
    refreshUsers: () => undefined,
    refreshCurrentUser: async () => undefined,
    canManageUsers: user.role === 'admin',
    canEditContent: user.role === 'admin' || user.role === 'instructor',
    canViewPeople: user.role !== 'student',
    oidcError: null,
    clearOidcError: () => undefined,
  }
}

function makeSummary(overrides: Partial<CollectionSummary> = {}): CollectionSummary {
  return {
    id: 1,
    name: 'Skull comparison',
    description: null,
    type: 'synchronized',
    visibility: 'private',
    hidden: false,
    owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' }],
    studentCurated: false,
    imageCount: 2,
    coverThumb: '/hriv-splash2.jpg',
    coverImageId: null,
    coverBlank: false,
    categoryId: null,
    sortOrder: 0,
    programIds: [],
    groupIds: [],
    version: 1,
    createdAt: FIXED_AT,
    updatedAt: FIXED_AT,
    permissions: {
      canEdit: true,
      canDelete: true,
      canChangeScope: true,
      canTransfer: false,
      canHide: false,
    },
    ...overrides,
  }
}

function makeImage(id: number, name: string): ImageItem {
  return {
    id,
    name,
    thumb: '/hriv-splash2.jpg',
    // .storybook/static/sample.dzi parses but serves no tiles, so mounted
    // viewers are deterministic instead of racing an open-failed fallback.
    tileSources: '/sample.dzi',
    active: true,
    sortOrder: id,
    version: 1,
  }
}

const summaries: CollectionSummary[] = [
  makeSummary(),
  makeSummary({
    id: 2,
    name: 'Fracture healing timeline',
    type: 'sequence',
    visibility: 'public',
    hidden: false,
    imageCount: 6,
    owners: [{ kind: 'program', programId: 1, name: 'Radiography' }],
    permissions: {
      canEdit: false,
      canDelete: false,
      canChangeScope: false,
      canTransfer: false,
      canHide: false,
    },
  }),
  makeSummary({
    id: 3,
    name: 'Cohort 2026A review set',
    visibility: 'restricted',
    hidden: false,
    imageCount: 4,
    owners: [{ kind: 'user', userId: 8, name: 'Grace Hopper' }],
    permissions: {
      canEdit: false,
      canDelete: false,
      canChangeScope: false,
      canTransfer: false,
      canHide: false,
    },
  }),
  makeSummary({
    id: 4,
    name: 'Draft — nothing added yet',
    type: 'sequence',
    imageCount: 0,
    coverThumb: null,
    coverImageId: null,
    coverBlank: false,
    // Student-curated: badge on the tile's media corner + disc prefix on
    // the student owner's name; marble-disc node + legend row in the graph.
    studentCurated: true,
    owners: [{ kind: 'user', userId: 9, name: 'Sam Student', role: 'student' }],
  }),
]

const detail: Collection = {
  ...makeSummary(),
  description: 'Frontal and lateral views side by side.',
  images: [makeImage(101, 'Skull — frontal'), makeImage(102, 'Skull — lateral')],
  programIds: [],
  groupIds: [],
  viewportState: {},
  memberCount: 2,
}

function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 1,
    label: 'Category',
    parentId: null,
    children: [],
    images: [],
    collections: [],
    programIds: [],
    groupIds: [],
    status: null,
    sortOrder: 0,
    version: 1,
    cardImageId: null,
    ...overrides,
  }
}

// Hematology → MLSC-3200 → Lab 3 — the filed-detail breadcrumb fixture.
const lab3 = makeCategory({ id: 30, label: 'Lab 3', parentId: 20 })
const mlsc3200 = makeCategory({ id: 20, label: 'MLSC-3200', parentId: 10, children: [lab3] })
const hematology = makeCategory({ id: 10, label: 'Hematology', children: [mlsc3200] })
const browseTree: Category[] = [hematology]

const filedDetail: Collection = {
  ...makeSummary({
    id: 5,
    name: 'Lab 3 slides',
    type: 'sequence',
    visibility: 'public',
    categoryId: 30,
    owners: [
      { kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' },
      { kind: 'user', userId: 9, name: 'Mira Patel', role: 'student' },
    ],
    permissions: {
      canEdit: true,
      canDelete: true,
      canChangeScope: true,
      canTransfer: true,
      canHide: true,
    },
  }),
  description: 'Filed deep inside the Hematology hierarchy.',
  images: [
    makeImage(101, 'Smear — low power'),
    makeImage(102, 'Smear — high power'),
    makeImage(103, 'Marrow core'),
  ],
  programIds: [],
  groupIds: [],
  viewportState: {},
  memberCount: 3,
}

interface StoryArgs {
  role: Role
  inventory?: boolean
  personal?: boolean
  /** Seed for the shared Type filter (was the sub-page before #1629). */
  typeFilter?: 'all' | 'sequence' | 'synchronized'
  categories?: Category[]
  /** #2102 — collection homes mode: Cards becomes the My Collections sections. */
  collectionHomes?: boolean
  /** The caller's owned collections — the My Collections feed (#2102). */
  myCollections?: CollectionSummary[]
  collections: CollectionSummary[]
  loading: boolean
  error: string | null
  selectedCollectionId: number | null
  detail: Collection | null
  detailLoading: boolean
  detailError: string | null
  onOpenCollection: (id: number) => void
  onOpenImage: (image: ImageItem) => void
}

function CollectionsPageExample(args: StoryArgs) {
  const [domain, setDomain] = useState<CollectionListFilters['domain']>(
    args.inventory ? 'course' : undefined,
  )
  const [filters, setFilters] = useState<CollectionListFilters>({
    type: args.typeFilter ?? 'all',
    mine: false,
    owner: 'any',
    q: '',
    visibility: [],
    categoryIds: [],
    scope: [],
    hidden: null,
    adminAccess: false,
  })
  // Stand-in for the hook's server-side sort/page state (#1631).
  const [sort, setSort] = useState<CollectionSort>({ key: 'updated', direction: 'desc' })
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const user = makeUser(args.role)
  // The real page receives a server-filtered/sorted/paged list; mirror that
  // here so the filter bar and pagination have effect.
  const scopedFilters = { ...filters, domain }
  const all = args.collections.filter((c) => matchesCollectionFilters(c, scopedFilters, user))
  // Fixture order stands in for the server's ordering — the sort state is
  // still tracked so header clicks respond, but rows are not reordered.
  void sort
  const collections = all.slice(page * pageSize, page * pageSize + pageSize)
  return (
    <AuthContext.Provider value={makeAuth(user)}>
      <Box sx={{ p: 3 }}>
        <CollectionsPage
          domainsEnabled={args.inventory || args.personal}
          accessLevelsEnabled={args.inventory || args.personal}
          onDomainChange={(next) => {
            setDomain(next)
            setPage(0)
          }}
          currentUser={user}
          programs={programs}
          groups={[]}
          collections={collections}
          total={all.length}
          sort={sort}
          onSortChange={setSort}
          page={page}
          onPageChange={setPage}
          pageSize={pageSize}
          onPageSizeChange={(n) => {
            setPageSize(n)
            setPage(0)
          }}
          listMode="full"
          loading={args.loading}
          error={args.error}
          filters={scopedFilters}
          onFiltersChange={(next) => {
            setFilters(next)
            setPage(0)
          }}
          ownerOptions={[
            { kind: 'user', userId: 7, name: 'Ada Lovelace' },
            { kind: 'user', userId: 8, name: 'Grace Hopper' },
            { kind: 'program', programId: 1, name: 'Radiography' },
          ]}
          selectedCollectionId={args.selectedCollectionId}
          detail={args.detail}
          detailLoading={args.detailLoading}
          detailError={args.detailError}
          onOpenCollection={args.onOpenCollection}
          onCloseCollection={() => undefined}
          onOpenImage={args.onOpenImage}
          selectedCollectionItemId={null}
          onSelectCollectionItem={() => undefined}
          onReorderImages={async () => undefined}
          onCollectionImageRenewed={() => undefined}
          onViewerError={() => undefined}
          onSaveViewport={async () => undefined}
          loadCollection={async () => detail}
          onCreate={async () => detail}
          onUpdate={async () => detail}
          onDelete={async () => undefined}
          onSaveOwners={async () => undefined}
          onTransfer={async () => undefined}
          categories={args.categories ?? []}
          onNavigateCategory={() => undefined}
          onToggleHidden={async () => undefined}
          collectionHomesEnabled={args.collectionHomes === true}
          myCollections={args.collectionHomes === true ? (args.myCollections ?? null) : undefined}
          onManageCollection={args.collectionHomes === true ? fn() : undefined}
        />
      </Box>
    </AuthContext.Provider>
  )
}

const meta = {
  title: 'Components/CollectionsPage',
  component: CollectionsPageExample,
  parameters: {
    layout: 'fullscreen',
    // Unselected ToggleButton text uses the theme's muted grey (4.37:1) — palette debt, see #1345.
    a11y: { test: 'todo' },
    docs: {
      description: {
        component:
          'The unified Collections page (#1629): one list with Cards / Table / Graph views (ToggleButtonGroup, top right — the view always opens on Cards), a shared FilterBar (Name text, Type and Owner popovers — owner options hidden for students — plus the client-side Visibility facet), Clear all + summary chips, create button, and the detail view — the sequence viewer for sequence collections (#1416) and the synchronized viewer for synchronized collections (#1417).',
      },
    },
  },
  argTypes: {
    role: {
      control: 'inline-radio',
      options: ['admin', 'instructor', 'staff', 'student'],
      description:
        'Role of the signed-in user (admins also get the orphaned owner filter; students see no owner filter).',
    },
  },
  args: {
    role: 'admin',
    collections: summaries,
    loading: false,
    error: null,
    selectedCollectionId: null,
    detail: null,
    detailLoading: false,
    detailError: null,
    onOpenCollection: fn(),
    onOpenImage: fn(),
  },
} satisfies Meta<typeof CollectionsPageExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  parameters: {
    // Card action area nests icon buttons + restricted chip palette — see #1345.
    a11y: { test: 'todo' },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    // The unified page shows every fixture until a Type facet narrows it.
    await expect(canvas.getAllByTestId('collection-card')).toHaveLength(4)
    await userEvent.click(canvas.getAllByTestId('collection-card-action-area')[0])
    await expect(args.onOpenCollection).toHaveBeenCalledWith(1)
  },
}

export const Filtered: Story = {
  parameters: {
    a11y: { test: 'todo' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Owner popover → "Owned by me".
    await userEvent.click(canvas.getByRole('button', { name: 'Owner' }))
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('menuitemradio', { name: 'Owned by me' }))
    await expect(canvas.getByText('Owner: Owned by me')).toBeInTheDocument()
    // Only Ada's collection remains — id 1 (id 4 is Sam Student's since #1698).
    const cards = canvas.getAllByTestId('collection-card')
    await expect(cards).toHaveLength(1)
    await expect(cards[0]).toHaveTextContent('Skull comparison')
    await expect(canvas.getAllByRole('button', { name: /^Edit / })).not.toHaveLength(0)
  },
}

export const Inventory: Story = {
  name: 'Manage Collections',
  args: {
    inventory: true,
    collectionHomes: true,
    categories: browseTree,
    collections: [
      makeSummary({ id: 11, name: 'Revision set' }),
      makeSummary({
        id: 12,
        name: 'Lab 3 slides',
        type: 'sequence',
        visibility: 'public',
        categoryId: 30,
      }),
      makeSummary({
        id: 13,
        name: 'Fracture healing',
        visibility: 'public',
        hidden: true,
        categoryId: 30,
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('tab', { name: 'Course' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(canvas.queryByText('Revision set')).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('tab', { name: 'All' }))
    await expect(canvas.getByText('Revision set')).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('tab', { name: 'Course' }))
  },
}

export const Personal: Story = {
  name: 'Personal Collections',
  args: {
    role: 'instructor',
    personal: true,
    collectionHomes: true,
    myCollections: [
      makeSummary({ id: 11, name: 'Revision set', categoryId: null, visibility: 'private' }),
      makeSummary({
        id: 12,
        name: 'For discussion',
        categoryId: null,
        type: 'sequence',
        visibility: 'public',
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Personal Collections' })).toBeVisible()
    await expect(canvas.queryByRole('tab')).not.toBeInTheDocument()
    const search = canvas.getByLabelText('Search personal collections')
    await userEvent.type(search, 'discussion')
    await expect(canvas.getAllByTestId('collection-card')).toHaveLength(1)
    await userEvent.clear(search)
  },
}

export const MyCollections: Story = {
  name: 'My Collections (collection homes)',
  args: {
    role: 'instructor',
    collectionHomes: true,
    categories: browseTree,
    myCollections: [
      makeSummary({ id: 11, name: 'Revision set', categoryId: null }),
      makeSummary({
        id: 12,
        name: 'Lab 3 slides',
        type: 'sequence',
        visibility: 'public',
        categoryId: 30,
        imageCount: 3,
      }),
    ],
  },
  parameters: {
    a11y: { test: 'todo' },
    docs: {
      description: {
        story:
          'Collection homes (#2102): the Collections page organises the caller’s owned set under My Collections / Course Collections tabs (course cards carry their category path), with client-side search/sort and a Manage-images affordance on each card. Table/Graph stay one toggle away for staff; students get the flat grid with no tabs or toggle.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Collections' })).toBeInTheDocument()
    const tabs = canvas.getByTestId('my-collections-tabs')
    await expect(within(tabs).getByRole('tab', { name: 'My Collections' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(canvas.getByTestId('my-collections-personal-grid')).toHaveTextContent(
      'Revision set',
    )
    await userEvent.click(within(tabs).getByRole('tab', { name: 'Course Collections' }))
    await expect(canvas.getByTestId('my-collections-courses-grid')).toHaveTextContent(
      'Lab 3 slides',
    )
    await expect(
      canvas.getByRole('button', { name: 'Manage Lab 3 slides images' }),
    ).toBeInTheDocument()
  },
}

export const Loading: Story = {
  args: { collections: [], loading: true },
  parameters: {
    chromatic: { pauseAnimationAtEnd: true },
  },
}

export const Empty: Story = {
  args: { collections: [] },
}

export const LoadError: Story = {
  name: 'Load Error',
  args: { collections: [], error: 'Failed to load collections.' },
}

export const Detail: Story = {
  args: { personal: true, selectedCollectionId: 1, detail },
  parameters: {
    a11y: { test: 'todo' },
    // The synchronized detail mounts real OpenSeadragon viewers whose tile
    // fetches fail in the sandbox; freeze the frame for a stable snapshot.
    chromatic: { pauseAnimationAtEnd: true, delay: 300 },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/owned by/)).toHaveTextContent('Personal Collection owned by You')
    const buttons = canvas.getAllByRole('button', { name: /^Open Skull/ })
    await expect(buttons).toHaveLength(2)
    await userEvent.click(buttons[0])
    await expect(args.onOpenImage).toHaveBeenCalledWith(detail.images[0])
  },
}

export const DetailFiled: Story = {
  name: 'Detail (filed in a category)',
  // Sequence detail filed in Hematology → MLSC-3200 → Lab 3 (#1559, #1564):
  // the top row carries the category breadcrumb (with the collection name +
  // image count as its trailing item) on the left and the action buttons on
  // the right; the type/visibility pills sit above the description.
  args: {
    inventory: true,
    categories: browseTree,
    selectedCollectionId: 5,
    detail: filedDetail,
  },
  parameters: {
    a11y: { test: 'todo' },
    chromatic: { pauseAnimationAtEnd: true, delay: 300 },
  },
}

export const DetailHidden: Story = {
  name: 'Detail (hidden)',
  // Curator view of a hidden collection (#1559): the controls desaturate
  // (no Hidden chip, #1567); showing happens in the Edit dialog.
  args: {
    selectedCollectionId: 5,
    detail: { ...filedDetail, hidden: true },
  },
  parameters: {
    a11y: { test: 'todo' },
    chromatic: { pauseAnimationAtEnd: true, delay: 300 },
  },
}

export const DetailNotFound: Story = {
  name: 'Detail Not Found',
  args: {
    selectedCollectionId: 999,
    detailError:
      'This collection could not be found. It may have been deleted or you may not have access to it.',
  },
}

export const CreateDialogOpen: Story = {
  name: 'Create Dialog Open',
  parameters: {
    a11y: { test: 'todo' },
    chromatic: { delay: 300 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'New collection' }))
    const body = within(canvasElement.ownerDocument.body)
    await expect(body.getByText('New Collection')).toBeInTheDocument()
  },
}
