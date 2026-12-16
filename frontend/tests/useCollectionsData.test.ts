import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, StrictMode } from 'react'
import { ApiError } from '../src/api'
import type { User } from '../src/types'
import {
  DEFAULT_COLLECTION_FILTERS,
  COLLECTION_NOT_FOUND_MESSAGE,
  collectionSortDefaultDirection,
  matchesCollectionFilters,
  normalizeCollectionFilters,
  toCollectionApiFilters,
  toCollectionPatch,
  useCollectionsData,
} from '../src/useCollectionsData'
import type { CollectionFormValues } from '../src/components/CollectionEditDialog'
import {
  makeApiCollection,
  makeApiCollectionSummary,
  makeCollection,
  makeImage,
} from './helpers/fixtures'

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>()
  return {
    ...actual,
    fetchCollections: vi.fn(),
    fetchCollectionsPaged: vi.fn(),
    fetchCollectionOwners: vi.fn(),
    fetchCollection: vi.fn(),
    createCollection: vi.fn(),
    updateCollection: vi.fn(),
    deleteCollection: vi.fn(),
    replaceCollectionImages: vi.fn(),
    replaceCollectionOwners: vi.fn(),
    saveCollectionViewport: vi.fn(),
    transferCollection: vi.fn(),
    moveCollection: vi.fn(),
  }
})

import {
  createCollection,
  deleteCollection,
  fetchCollection,
  fetchCollections,
  fetchCollectionsPaged,
  fetchCollectionOwners,
  moveCollection,
  replaceCollectionImages,
  replaceCollectionOwners,
  saveCollectionViewport,
  transferCollection,
  updateCollection,
} from '../src/api'

const fetchCollectionsMock = vi.mocked(fetchCollections)
const fetchCollectionsPagedMock = vi.mocked(fetchCollectionsPaged)
const fetchCollectionOwnersMock = vi.mocked(fetchCollectionOwners)
const fetchCollectionMock = vi.mocked(fetchCollection)
const createCollectionMock = vi.mocked(createCollection)
const updateCollectionMock = vi.mocked(updateCollection)
const deleteCollectionMock = vi.mocked(deleteCollection)
const replaceCollectionImagesMock = vi.mocked(replaceCollectionImages)
const saveCollectionViewportMock = vi.mocked(saveCollectionViewport)
const transferCollectionMock = vi.mocked(transferCollection)
const replaceCollectionOwnersMock = vi.mocked(replaceCollectionOwners)
const moveCollectionMock = vi.mocked(moveCollection)

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 7,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'instructor',
    active: true,
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
    ...overrides,
  } as User
}

const VALUES: CollectionFormValues = {
  name: 'Skulls',
  description: 'Frontal vs lateral',
  type: 'sequence',
  visibility: 'private',
  programIds: [],
  groupIds: [],
}

function renderData(
  options: Partial<Parameters<typeof useCollectionsData>[0]> = {},
  user: User | null = makeUser(),
) {
  return renderHook(
    (props: Partial<Parameters<typeof useCollectionsData>[0]>) =>
      useCollectionsData({
        enabled: true,
        currentUser: user,
        selectedCollectionId: null,
        type: 'all',
        refreshToken: 0,
        backgroundRefresh: false,
        // Existing cases exercise the legacy full-set contract; the paged
        // path has its own suite below (#1631).
        listMode: 'full',
        ...options,
        ...props,
      }),
    { initialProps: {} },
  )
}

describe('normalizeCollectionFilters', () => {
  const userOwner = { kind: 'user', userId: 3, name: 'X' } as const
  const programOwner = { kind: 'program', programId: 4, name: 'P' } as const

  it('returns the same object when nothing needs dropping', () => {
    const filters = {
      ...DEFAULT_COLLECTION_FILTERS,
      type: 'sequence',
      owner: userOwner,
    } as const
    expect(normalizeCollectionFilters(filters, { role: 'instructor' })).toBe(filters)
    expect(normalizeCollectionFilters(DEFAULT_COLLECTION_FILTERS, { role: 'student' })).toBe(
      DEFAULT_COLLECTION_FILTERS,
    )
  })

  it('drops every owner facet for students, keeping type and mine', () => {
    for (const owner of [userOwner, programOwner, 'orphaned'] as const) {
      expect(
        normalizeCollectionFilters(
          { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence', mine: true, owner },
          { role: 'student' },
        ),
      ).toEqual({ ...DEFAULT_COLLECTION_FILTERS, type: 'sequence', mine: true })
    }
  })

  it('drops orphaned for every non-admin but keeps explicit owners', () => {
    const orphaned = { ...DEFAULT_COLLECTION_FILTERS, owner: 'orphaned' } as const
    expect(normalizeCollectionFilters(orphaned, { role: 'admin' })).toBe(orphaned)
    for (const user of [{ role: 'instructor' }, { role: 'staff' }, null] as const) {
      expect(normalizeCollectionFilters(orphaned, user)).toEqual({ ...orphaned, owner: 'any' })
      expect(normalizeCollectionFilters({ ...orphaned, owner: programOwner }, user)).toEqual({
        ...orphaned,
        owner: programOwner,
      })
    }
  })

  it('keeps adminAccess for admins only while the rollout flag is on', () => {
    const elevated = { ...DEFAULT_COLLECTION_FILTERS, adminAccess: true }
    expect(normalizeCollectionFilters(elevated, { role: 'admin' }, true)).toBe(elevated)
    for (const [user, enabled] of [
      [{ role: 'admin' }, false],
      [{ role: 'instructor' }, true],
      [null, true],
    ] as const) {
      expect(normalizeCollectionFilters(elevated, user, enabled)).toEqual({
        ...elevated,
        adminAccess: false,
      })
    }
  })
})

describe('toCollectionApiFilters', () => {
  it('sends nothing for the defaults', () => {
    expect(toCollectionApiFilters(DEFAULT_COLLECTION_FILTERS, { role: 'admin' })).toEqual({})
  })

  it('maps type, mine and owner filters', () => {
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence', mine: true },
        { role: 'student' },
      ),
    ).toEqual({ type: 'sequence', mine: true })
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, owner: { kind: 'user', userId: 3, name: 'X' } },
        { role: 'instructor' },
      ),
    ).toEqual({ owner_user_id: 3 })
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, owner: { kind: 'program', programId: 4, name: 'P' } },
        { role: 'staff' },
      ),
    ).toEqual({ owner_program_id: 4 })
  })

  it('never sends owner_* or orphaned for students', () => {
    const owners = [
      { kind: 'user', userId: 3, name: 'X' },
      { kind: 'program', programId: 4, name: 'P' },
      'orphaned',
    ] as const
    for (const owner of owners) {
      const api = toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence', owner },
        { role: 'student' },
      )
      expect(api).toEqual({ type: 'sequence' })
      expect(api).not.toHaveProperty('owner_user_id')
      expect(api).not.toHaveProperty('owner_program_id')
      expect(api).not.toHaveProperty('orphaned')
    }
  })

  it('only sends orphaned for admins', () => {
    const filters = { ...DEFAULT_COLLECTION_FILTERS, owner: 'orphaned' } as const
    expect(toCollectionApiFilters(filters, { role: 'admin' })).toEqual({ orphaned: true })
    expect(toCollectionApiFilters(filters, { role: 'instructor' })).toEqual({})
    expect(toCollectionApiFilters(filters, null)).toEqual({})
  })

  it('sends admin_access only for admins while the flag is on (#1985)', () => {
    const elevated = { ...DEFAULT_COLLECTION_FILTERS, adminAccess: true }
    expect(
      toCollectionApiFilters(elevated, { role: 'admin' }, { accessLevelsEnabled: true }),
    ).toEqual({ admin_access: true })
    expect(toCollectionApiFilters(elevated, { role: 'admin' })).toEqual({})
    expect(
      toCollectionApiFilters(elevated, { role: 'instructor' }, { accessLevelsEnabled: true }),
    ).toEqual({})
  })

  it('lets mine win over an owner filter', () => {
    expect(
      toCollectionApiFilters(
        {
          ...DEFAULT_COLLECTION_FILTERS,
          mine: true,
          owner: { kind: 'user', userId: 3, name: 'X' },
        },
        { role: 'admin' },
      ),
    ).toEqual({ mine: true })
  })

  it('paged mode adds the facets, sort and 1-based page (#1631)', () => {
    expect(
      toCollectionApiFilters(
        {
          ...DEFAULT_COLLECTION_FILTERS,
          type: 'sequence',
          q: '  skull ',
          visibility: ['restricted', 'private'],
          categoryIds: [9, 4],
        },
        { role: 'instructor' },
        { listMode: 'paged', sort: 'name', direction: 'asc', page: 2, pageSize: 25 },
      ),
    ).toEqual({
      type: 'sequence',
      q: 'skull',
      visibility: ['private', 'restricted'],
      category_ids: [4, 9],
      sort: 'name',
      direction: 'asc',
      page: 3,
      page_size: 25,
    })
  })

  it('paged mode maps the UI sort keys to API keys and default directions (#1631)', () => {
    for (const [key, apiKey] of [
      ['scope', 'access_level'],
      ['images', 'image_count'],
      ['visibility', 'hidden'],
      ['created', 'created_at'],
      ['updated', 'updated_at'],
    ] as const) {
      expect(
        toCollectionApiFilters(
          DEFAULT_COLLECTION_FILTERS,
          { role: 'admin' },
          {
            listMode: 'paged',
            sort: key,
            page: 0,
            pageSize: 10,
          },
        ),
      ).toMatchObject({
        sort: apiKey,
        direction: collectionSortDefaultDirection(key),
        page: 1,
        page_size: 10,
      })
    }
    expect(collectionSortDefaultDirection('id')).toBe('desc')
    expect(collectionSortDefaultDirection('images')).toBe('desc')
    expect(collectionSortDefaultDirection('name')).toBe('asc')
  })

  it('full mode omits the search/facet/sort/page params entirely (#1631)', () => {
    expect(
      toCollectionApiFilters(
        {
          ...DEFAULT_COLLECTION_FILTERS,
          q: 'skull',
          visibility: ['private'],
          categoryIds: [4],
        },
        { role: 'admin' },
        { listMode: 'full', sort: 'name', direction: 'asc', page: 3, pageSize: 10 },
      ),
    ).toEqual({})
  })

  it('paged mode maps a single Scope selection to student_curated', () => {
    const page = { listMode: 'paged' as const, sort: 'updated' as const, page: 0, pageSize: 10 }
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['student'] },
        { role: 'admin' },
        page,
      ),
    ).toMatchObject({ student_curated: true })
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['instructor_admin'] },
        { role: 'admin' },
        page,
      ),
    ).toMatchObject({ student_curated: false })
    // Both buckets selected covers the universe — nothing is sent.
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['instructor_admin', 'student'] },
        { role: 'admin' },
        page,
      ),
    ).not.toHaveProperty('student_curated')
    // The graph's full-set request carries no facets at all.
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['student'] },
        { role: 'admin' },
        { listMode: 'full' },
      ),
    ).toEqual({})
  })

  it('paged mode still applies the legacy filters and keeps blank q out', () => {
    expect(
      toCollectionApiFilters(
        { ...DEFAULT_COLLECTION_FILTERS, mine: true, q: '   ' },
        { role: 'admin' },
        { listMode: 'paged', sort: 'updated', direction: 'desc', page: 0, pageSize: 50 },
      ),
    ).toEqual({ mine: true, sort: 'updated_at', direction: 'desc', page: 1, page_size: 50 })
  })
})

describe('matchesCollectionFilters', () => {
  const mine = makeCollection({ owners: [{ kind: 'user', userId: 7, name: 'Ada' }] })
  const theirs = makeCollection({ owners: [{ kind: 'user', userId: 8, name: 'Bob' }] })
  const program = makeCollection({ owners: [{ kind: 'program', programId: 2, name: 'P' }] })
  const orphan = makeCollection({ owners: [] })
  const user = makeUser()

  it('accepts everything for the defaults', () => {
    expect(matchesCollectionFilters(theirs, DEFAULT_COLLECTION_FILTERS, user)).toBe(true)
  })

  it('applies the type filter', () => {
    expect(
      matchesCollectionFilters(mine, { ...DEFAULT_COLLECTION_FILTERS, type: 'sequence' }, user),
    ).toBe(false)
    expect(
      matchesCollectionFilters(mine, { ...DEFAULT_COLLECTION_FILTERS, type: 'synchronized' }, user),
    ).toBe(true)
  })

  it('applies mine, orphaned and owner filters', () => {
    const mineOnly = { ...DEFAULT_COLLECTION_FILTERS, mine: true }
    expect(matchesCollectionFilters(mine, mineOnly, user)).toBe(true)
    expect(matchesCollectionFilters(theirs, mineOnly, user)).toBe(false)
    const orphaned = { ...DEFAULT_COLLECTION_FILTERS, owner: 'orphaned' as const }
    expect(matchesCollectionFilters(orphan, orphaned, user)).toBe(true)
    expect(matchesCollectionFilters(mine, orphaned, user)).toBe(false)
    const byUser = { ...DEFAULT_COLLECTION_FILTERS, owner: theirs.owners[0] }
    expect(matchesCollectionFilters(theirs, byUser, user)).toBe(true)
    expect(matchesCollectionFilters(mine, byUser, user)).toBe(false)
    const byProgram = { ...DEFAULT_COLLECTION_FILTERS, owner: program.owners[0] }
    expect(matchesCollectionFilters(program, byProgram, user)).toBe(true)
    expect(matchesCollectionFilters(orphan, byProgram, user)).toBe(false)
  })

  it('matches a co-owned collection on any of its owners (#1531)', () => {
    const shared = makeCollection({
      owners: [
        { kind: 'user', userId: 7, name: 'Ada' },
        { kind: 'user', userId: 8, name: 'Bob' },
      ],
    })
    expect(
      matchesCollectionFilters(shared, { ...DEFAULT_COLLECTION_FILTERS, mine: true }, user),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        shared,
        { ...DEFAULT_COLLECTION_FILTERS, owner: { kind: 'user', userId: 8, name: 'Bob' } },
        user,
      ),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        shared,
        { ...DEFAULT_COLLECTION_FILTERS, owner: 'orphaned' as const },
        user,
      ),
    ).toBe(false)
  })

  it('applies the q, visibility and category facets (#1631)', () => {
    const row = makeCollection({
      name: 'Skull comparison',
      description: 'Frontal and lateral',
      visibility: 'private',
      categoryId: 4,
      owners: [{ kind: 'user', userId: 9, name: 'Bob' }],
    })
    // q is a case-insensitive substring over name, description and owner.
    expect(matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, q: 'SKULL' }, user)).toBe(
      true,
    )
    expect(
      matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, q: 'lateral' }, user),
    ).toBe(true)
    expect(matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, q: 'bob' }, user)).toBe(
      true,
    )
    expect(
      matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, q: 'pelvis' }, user),
    ).toBe(false)
    expect(
      matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, visibility: [] }, user),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        row,
        { ...DEFAULT_COLLECTION_FILTERS, visibility: ['private', 'public'] },
        user,
      ),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        row,
        { ...DEFAULT_COLLECTION_FILTERS, visibility: ['public'] },
        user,
      ),
    ).toBe(false)
    // Category is NOT mirrored (#1631): the server facet is ancestor-aware
    // and the hook has no category tree, so `categoryIds` never rejects a
    // row — the follow-up reload reconciles membership.
    expect(
      matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, categoryIds: [4] }, user),
    ).toBe(true)
    expect(
      matchesCollectionFilters(row, { ...DEFAULT_COLLECTION_FILTERS, categoryIds: [5] }, user),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        makeCollection({ categoryId: null }),
        { ...DEFAULT_COLLECTION_FILTERS, categoryIds: [4] },
        user,
      ),
    ).toBe(true)
  })

  it('applies the Scope facet to the student-curated marker', () => {
    const student = makeCollection({ studentCurated: true })
    // The two buckets cover the universe: one selection splits the set,
    // both (or none) match everything.
    for (const row of [student, theirs, program, orphan]) {
      expect(matchesCollectionFilters(row, DEFAULT_COLLECTION_FILTERS, user)).toBe(true)
    }
    expect(
      matchesCollectionFilters(
        student,
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['student'] },
        user,
      ),
    ).toBe(true)
    expect(
      matchesCollectionFilters(theirs, { ...DEFAULT_COLLECTION_FILTERS, scope: ['student'] }, user),
    ).toBe(false)
    expect(
      matchesCollectionFilters(
        student,
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['instructor_admin'] },
        user,
      ),
    ).toBe(false)
    expect(
      matchesCollectionFilters(
        program,
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['instructor_admin'] },
        user,
      ),
    ).toBe(true)
    expect(
      matchesCollectionFilters(
        student,
        { ...DEFAULT_COLLECTION_FILTERS, scope: ['student', 'instructor_admin'] },
        user,
      ),
    ).toBe(true)
  })
})

describe('toCollectionPatch', () => {
  it('sends the full form when there is no baseline', () => {
    expect(toCollectionPatch({ ...VALUES, visibility: 'public' }, null, 3)).toEqual({
      name: 'Skulls',
      description: 'Frontal vs lateral',
      visibility: 'public',
      version: 3,
    })
    expect(
      toCollectionPatch({ ...VALUES, visibility: 'restricted', programIds: [1] }, null, 3),
    ).toMatchObject({ visibility: 'restricted', program_ids: [1], group_ids: [] })
  })

  it('omits visibility and scope for a metadata-only edit of a restricted collection', () => {
    const baseline = makeCollection({
      name: 'Old',
      description: 'Frontal vs lateral',
      visibility: 'restricted',
      programIds: [1],
      groupIds: [10],
      version: 2,
    })
    const patch = toCollectionPatch(
      { ...VALUES, visibility: 'restricted', programIds: [1], groupIds: [10] },
      baseline,
      2,
    )
    expect(patch).toEqual({ name: 'Skulls', version: 2 })
  })

  it('sends scope when it changes, even if visibility stays restricted', () => {
    const baseline = makeCollection({
      name: 'Skulls',
      description: 'Frontal vs lateral',
      visibility: 'restricted',
      programIds: [1, 2],
      groupIds: [],
    })
    expect(
      toCollectionPatch(
        { ...VALUES, visibility: 'restricted', programIds: [2, 1], groupIds: [] },
        baseline,
        1,
      ),
    ).toEqual({ version: 1 })
    expect(
      toCollectionPatch(
        { ...VALUES, visibility: 'restricted', programIds: [1], groupIds: [] },
        baseline,
        1,
      ),
    ).toEqual({ program_ids: [1], group_ids: [], version: 1 })
  })

  it('sends visibility plus scope when switching to restricted, and only visibility when leaving', () => {
    const publicBaseline = makeCollection({
      name: 'Skulls',
      description: 'Frontal vs lateral',
      visibility: 'public',
    })
    expect(
      toCollectionPatch(
        { ...VALUES, visibility: 'restricted', programIds: [1], groupIds: [] },
        publicBaseline,
        1,
      ),
    ).toEqual({ visibility: 'restricted', program_ids: [1], group_ids: [], version: 1 })
    const restrictedBaseline = makeCollection({
      name: 'Skulls',
      description: 'Frontal vs lateral',
      visibility: 'restricted',
      programIds: [1],
    })
    expect(
      toCollectionPatch(
        { ...VALUES, visibility: 'public', description: null },
        restrictedBaseline,
        5,
      ),
    ).toEqual({ description: null, visibility: 'public', version: 5 })
  })
})

describe('useCollectionsData', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchCollectionsMock.mockResolvedValue([])
    // Both list modes go through fetchCollectionsPaged (#1619); delegate to
    // the fetchCollections stub so the existing full-mode mocks and
    // call assertions still describe what the hook fetched.
    fetchCollectionsPagedMock.mockImplementation(async (filters, init) => {
      const items = await (init === undefined
        ? fetchCollectionsMock(filters)
        : fetchCollectionsMock(filters, init))
      return { items, total: items.length, etag: null, notModified: false }
    })
    fetchCollectionOwnersMock.mockResolvedValue([])
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    delete (document as { visibilityState?: unknown }).visibilityState
  })

  it('does not fetch while disabled or logged out', () => {
    renderData({ enabled: false })
    renderData({}, null)
    expect(fetchCollectionsMock).not.toHaveBeenCalled()
  })

  it('loads and maps the list, fetching owner options from /collections/owners (#1631)', async () => {
    fetchCollectionsMock.mockResolvedValue([
      makeApiCollectionSummary({ id: 1, owners: [{ user_id: 7, name: 'Zed' }] }),
      makeApiCollectionSummary({ id: 2, owners: [{ program_id: 3, name: 'Anatomy' }] }),
      makeApiCollectionSummary({ id: 3, owners: [{ user_id: 7, name: 'Zed' }] }),
      makeApiCollectionSummary({ id: 4, owners: [] }),
    ])
    // The facet comes from GET /collections/owners now that the list is
    // paged — the endpoint already dedupes and sorts.
    fetchCollectionOwnersMock.mockResolvedValue([
      { program_id: 3, name: 'Anatomy' },
      { user_id: 7, name: 'Zed' },
    ])
    const { result } = renderData()
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.collections.map((c) => c.id)).toEqual([1, 2, 3, 4])
    expect(result.current.collections[0].owners).toEqual([{ kind: 'user', userId: 7, name: 'Zed' }])
    await waitFor(() =>
      expect(result.current.ownerOptions).toEqual([
        { kind: 'program', programId: 3, name: 'Anatomy' },
        { kind: 'user', userId: 7, name: 'Zed' },
      ]),
    )
    expect(fetchCollectionsMock).toHaveBeenCalledWith({})
    expect(fetchCollectionOwnersMock).toHaveBeenCalledWith(undefined, undefined, false, undefined)
  })

  it('scopes rows, paging and owners and drops elevation outside the inventory', async () => {
    fetchCollectionsMock.mockResolvedValue([])
    const { result, rerender } = renderData(
      { inventoryDomain: 'course', listMode: 'paged', accessLevelsEnabled: true },
      makeUser({ role: 'admin' }),
    )
    await waitFor(() =>
      expect(fetchCollectionOwnersMock).toHaveBeenLastCalledWith(
        undefined,
        undefined,
        false,
        'course',
      ),
    )
    act(() => result.current.setFilters({ ...result.current.filters, adminAccess: true, q: 'lab' }))
    act(() => result.current.setPage(2))
    await waitFor(() =>
      expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ domain: 'course', admin_access: true, page: 3 }),
      ),
    )
    rerender({ inventoryDomain: 'personal' })
    await waitFor(() =>
      expect(fetchCollectionOwnersMock).toHaveBeenLastCalledWith(
        undefined,
        undefined,
        true,
        'personal',
      ),
    )
    expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'personal', page: 1, q: 'lab' }),
    )
    rerender({ inventoryDomain: undefined })
    await waitFor(() =>
      expect(fetchCollectionOwnersMock).toHaveBeenLastCalledWith(
        undefined,
        undefined,
        false,
        undefined,
      ),
    )
    expect(result.current.filters).toEqual(DEFAULT_COLLECTION_FILTERS)
  })

  it('does not duplicate the initial list request when StrictMode replays effects', async () => {
    const currentUser = makeUser()
    renderHook(
      () =>
        useCollectionsData({
          enabled: true,
          currentUser,
          selectedCollectionId: null,
          type: 'synchronized',
          refreshToken: 0,
          backgroundRefresh: false,
          listMode: 'full',
        }),
      { wrapper: ({ children }) => createElement(StrictMode, null, children) },
    )
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
  })

  it('does not refetch when auth refreshes the same user object', async () => {
    const currentUser = makeUser()
    const { rerender } = renderData({}, currentUser)
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
    rerender({ currentUser: { ...currentUser } })
    expect(fetchCollectionsMock).toHaveBeenCalledTimes(1)
  })

  it('refetches with role-aware API filters when filters change', async () => {
    const { result } = renderData({ type: 'sequence' }, makeUser({ role: 'student' }))
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
    // `type` lives in the filter state since #1629 — setFilters may change
    // it freely; `orphaned` still drops for students.
    act(() =>
      result.current.setFilters({
        ...DEFAULT_COLLECTION_FILTERS,
        type: 'synchronized',
        mine: true,
        owner: 'orphaned',
      }),
    )
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ type: 'synchronized', mine: true })
  })

  it('drops a stale owner facet when the current user becomes a student', async () => {
    const admin = makeUser({ id: 1, role: 'admin' })
    const student = makeUser({ id: 2, role: 'student' })
    const owner = { kind: 'user', userId: 9, name: 'Zed' } as const
    const { result, rerender } = renderData({}, admin)
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
    act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, owner }))
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ owner_user_id: 9 })
    expect(result.current.filters.owner).toEqual(owner)

    rerender({ currentUser: student })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(3))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({})
    expect(result.current.filters).toEqual(DEFAULT_COLLECTION_FILTERS)

    // A collection the student saves must not be hidden by the admin's leftover owner selection.
    createCollectionMock.mockResolvedValueOnce(
      makeApiCollection({ id: 42, owners: [{ user_id: 2, name: 'Student' }] }),
    )
    fetchCollectionsMock.mockRejectedValueOnce(new ApiError(403, 'Refresh failed'))
    await act(async () => {
      await result.current.create(VALUES)
    })
    expect(result.current.collections.map((c) => c.id)).toEqual([42])
    await waitFor(() => expect(result.current.error).toBe('Refresh failed'))
    expect(result.current.collections.map((c) => c.id)).toEqual([42])
  })

  it("forgets a previous user's owner selection instead of restoring it for the next non-student", async () => {
    const admin = makeUser({ id: 1, role: 'admin' })
    const student = makeUser({ id: 2, role: 'student' })
    const instructor = makeUser({ id: 3, role: 'instructor' })
    const owner = { kind: 'user', userId: 9, name: 'Zed' } as const
    const { result, rerender } = renderData({}, admin)
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
    act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, owner }))
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))

    rerender({ currentUser: student })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(3))
    expect(result.current.filters).toEqual(DEFAULT_COLLECTION_FILTERS)

    rerender({ currentUser: instructor })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(4))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({})
    expect(result.current.filters).toEqual(DEFAULT_COLLECTION_FILTERS)

    // The new user can still pick their own owner filter.
    act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, owner }))
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(5))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ owner_user_id: 9 })
  })

  it("does not keep the previous user's cards when the next account's load fails", async () => {
    const admin = makeUser({ id: 1, role: 'admin' })
    const student = makeUser({ id: 2, role: 'student' })
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, owners: [{ user_id: 9, name: 'Zed' }] }),
    ])
    fetchCollectionOwnersMock.mockResolvedValue([{ user_id: 9, name: 'Zed' }])
    const { result, rerender } = renderData({}, admin)
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))
    expect(result.current.ownerOptions).toHaveLength(1)

    fetchCollectionsMock.mockRejectedValueOnce(new ApiError(403, 'Forbidden'))
    rerender({ currentUser: student })
    await waitFor(() => expect(result.current.error).toBe('Forbidden'))
    expect(result.current.collections).toEqual([])
    expect(result.current.ownerOptions).toEqual([])
  })

  it('refreshes with the filters in effect when a save finishes, not those at its start', async () => {
    const { result, rerender } = renderData()
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))

    let resolveCreate!: (value: ReturnType<typeof makeApiCollection>) => void
    createCollectionMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )
    let created: Promise<unknown>
    act(() => {
      created = result.current.create(VALUES)
    })
    act(() => rerender({ type: 'sequence' }))
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ type: 'sequence' })

    fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary({ id: 5 })])
    await act(async () => {
      resolveCreate(makeApiCollection({ id: 42 }))
      await created
    })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(3))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ type: 'sequence' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([5]))
  })

  it('places a finished save against the current filters, not those at its start', async () => {
    const { result, rerender } = renderData()
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))

    let resolveCreate!: (value: ReturnType<typeof makeApiCollection>) => void
    createCollectionMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )
    let created: Promise<unknown>
    act(() => {
      created = result.current.create({ ...VALUES, type: 'synchronized' })
    })
    // Switch to a filter the pending collection will not satisfy before it resolves.
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 5, type: 'sequence' }),
    ])
    act(() => rerender({ type: 'sequence' }))
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([5]))

    // A failed background refresh leaves the optimistic placement in charge.
    fetchCollectionsMock.mockRejectedValueOnce(new ApiError(403, 'Refresh failed'))
    await act(async () => {
      resolveCreate(makeApiCollection({ id: 42, type: 'synchronized' }))
      await created
    })
    await waitFor(() => expect(result.current.error).toBe('Refresh failed'))
    expect(result.current.collections.map((c) => c.id)).toEqual([5])
  })

  it('keeps owner options from the endpoint while an owner filter is active', async () => {
    fetchCollectionOwnersMock.mockResolvedValue([
      { user_id: 7, name: 'Ada' },
      { user_id: 8, name: 'Bob' },
    ])
    const { result } = renderData()
    await waitFor(() => expect(result.current.ownerOptions).toHaveLength(2))
    // The owners endpoint takes only the type facet — an owner selection
    // must not collapse the menu to the chosen row.
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 2, owners: [{ user_id: 8, name: 'Bob' }] }),
    ])
    act(() =>
      result.current.setFilters({
        ...DEFAULT_COLLECTION_FILTERS,
        owner: { kind: 'user', userId: 8, name: 'Bob' },
      }),
    )
    await waitFor(() => expect(result.current.collections).toHaveLength(1))
    await waitFor(() =>
      expect(fetchCollectionOwnersMock).toHaveBeenLastCalledWith(
        undefined,
        undefined,
        false,
        undefined,
      ),
    )
    expect(result.current.ownerOptions).toHaveLength(2)
  })

  it('skips the owners endpoint for students', async () => {
    fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
    const { result } = renderData({}, makeUser({ role: 'student' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.collections).toHaveLength(1)
    expect(fetchCollectionOwnersMock).not.toHaveBeenCalled()
    expect(result.current.ownerOptions).toEqual([])
  })

  it('passes the active type facet to the owners endpoint', async () => {
    const { result } = renderData({ type: 'sequence' })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(fetchCollectionOwnersMock).toHaveBeenCalledWith('sequence', undefined, false, undefined)
  })

  it('sends admin_access on list, detail and writes only after an admin opts in', async () => {
    const admin = makeUser({ role: 'admin' })
    fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
    fetchCollectionMock.mockResolvedValue(makeApiCollection({ id: 1, name: 'Old', version: 2 }))
    updateCollectionMock.mockResolvedValue(makeApiCollection({ id: 1, name: 'New', version: 3 }))
    const { result } = renderData({ selectedCollectionId: 1, accessLevelsEnabled: true }, admin)
    await waitFor(() => expect(result.current.detail?.id).toBe(1))
    // Opt-in arrives only via the filter — the first calls are unflagged.
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({})
    await act(async () => {
      result.current.setFilters({ ...result.current.filters, adminAccess: true })
    })
    await waitFor(() =>
      expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ admin_access: true }),
    )
    await waitFor(() => expect(fetchCollectionMock).toHaveBeenLastCalledWith(1, true))
    const baseline = makeCollection({ id: 1, name: 'Old', version: 2 })
    await act(async () => {
      await result.current.update(1, { ...VALUES, name: 'New' }, 2, baseline)
    })
    expect(updateCollectionMock).toHaveBeenLastCalledWith(1, { name: 'New', version: 2 }, true)
  })

  it('elevates the first detail read for ids named in elevatedCollectionIds (#2102 review)', async () => {
    const admin = makeUser({ role: 'admin' })
    fetchCollectionsMock.mockResolvedValue([])
    fetchCollectionMock.mockResolvedValue(makeApiCollection({ id: 1, version: 1 }))
    const { result } = renderData(
      { selectedCollectionId: 1, accessLevelsEnabled: true, elevatedCollectionIds: new Set([1]) },
      admin,
    )
    await waitFor(() => expect(result.current.detail?.id).toBe(1))
    // The fleet opt-in filter stays off — elevation comes from the id set
    // (rows opened from the Admin ownerless list were listed with
    // admin_access, so a Private orphan would otherwise 404 on open).
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({})
    expect(fetchCollectionMock).toHaveBeenLastCalledWith(1, true)
  })

  it('never elevates elevatedCollectionIds for non-admins or when the rollout flag is off', async () => {
    fetchCollectionsMock.mockResolvedValue([])
    fetchCollectionMock.mockResolvedValue(makeApiCollection({ id: 1, version: 1 }))
    const instructor = renderData(
      { selectedCollectionId: 1, accessLevelsEnabled: true, elevatedCollectionIds: new Set([1]) },
      makeUser({ role: 'instructor' }),
    )
    await waitFor(() => expect(instructor.result.current.detail?.id).toBe(1))
    expect(fetchCollectionMock).toHaveBeenLastCalledWith(1, false)

    fetchCollectionMock.mockClear()
    const adminFlagOff = renderData(
      { selectedCollectionId: 1, accessLevelsEnabled: false, elevatedCollectionIds: new Set([1]) },
      makeUser({ role: 'admin' }),
    )
    await waitFor(() => expect(adminFlagOff.result.current.detail?.id).toBe(1))
    expect(fetchCollectionMock).toHaveBeenLastCalledWith(1, false)
  })

  it('never sends admin_access for non-admin users even when the filter is set', async () => {
    fetchCollectionsMock.mockResolvedValue([])
    const { result } = renderData({ accessLevelsEnabled: true }, makeUser({ role: 'instructor' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      result.current.setFilters({ ...result.current.filters, adminAccess: true })
    })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenLastCalledWith({}))
    expect(fetchCollectionsMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ admin_access: true }),
    )
  })

  it('never sends admin_access while the rollout flag is off', async () => {
    // With access levels off, an admin reads and edits a Private-not-owned
    // collection under the legacy rule — `admin_access` must never ride
    // those calls or the server 404s edits that used to work (#1985).
    fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 5, owners: [] })])
    fetchCollectionMock.mockResolvedValue(makeApiCollection({ id: 5, owners: [], version: 1 }))
    replaceCollectionOwnersMock.mockResolvedValue(makeApiCollection({ id: 5, version: 2 }))
    const { result } = renderData({ accessLevelsEnabled: false }, makeUser({ role: 'admin' }))
    await waitFor(() => expect(result.current.collections).toHaveLength(1))
    await act(async () => {
      result.current.setFilters({ ...result.current.filters, adminAccess: true })
    })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenLastCalledWith({}))
    await act(async () => {
      await result.current.saveOwners(5, [9])
    })
    expect(fetchCollectionMock).toHaveBeenLastCalledWith(5, false)
    expect(replaceCollectionOwnersMock).toHaveBeenLastCalledWith(
      5,
      { user_ids: [9], version: 1 },
      false,
    )
  })

  it('surfaces list errors and clears them on retry', async () => {
    fetchCollectionsMock.mockRejectedValueOnce(new ApiError(403, 'Not allowed'))
    const { result } = renderData()
    await waitFor(() => expect(result.current.error).toBe('Not allowed'))
    fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary()])
    await act(() => result.current.reload())
    expect(result.current.error).toBeNull()
    expect(result.current.collections).toHaveLength(1)
  })

  it('ignores stale list responses that resolve after a newer request', async () => {
    let resolveFirst: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void = () => {}
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
    )
    fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary({ id: 2 })])
    const { result, rerender } = renderData()
    act(() => rerender({ type: 'sequence' }))
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([2]))
    act(() => resolveFirst([makeApiCollectionSummary({ id: 1 })]))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.collections.map((c) => c.id)).toEqual([2])
  })

  it('hides rows from the previous type while the new type loads', async () => {
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, type: 'sequence' }),
    ])
    let resolveSynchronized!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSynchronized = resolve
        }),
    )
    const { result, rerender } = renderData({ type: 'sequence' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))

    rerender({ type: 'synchronized' })
    expect(result.current.collections).toEqual([])
    expect(result.current.loading).toBe(true)
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ type: 'synchronized' })

    await act(async () => {
      resolveSynchronized([makeApiCollectionSummary({ id: 2, type: 'synchronized' })])
    })
    expect(result.current.collections.map((c) => c.id)).toEqual([2])
  })

  it('keeps a first-visit load empty when create completes before it resolves', async () => {
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, type: 'sequence' }),
    ])
    let resolveSynchronized!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSynchronized = resolve
        }),
    )
    const { result, rerender } = renderData({ type: 'sequence' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))

    rerender({ type: 'synchronized' })
    expect(result.current.collections).toEqual([])
    expect(result.current.loading).toBe(true)

    createCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 42, type: 'synchronized' }))
    let resolveRefresh!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
    )
    await act(async () => {
      await result.current.create({ ...VALUES, type: 'synchronized' })
    })
    expect(result.current.collections).toEqual([])
    expect(result.current.loading).toBe(true)

    await act(async () => {
      resolveSynchronized([makeApiCollectionSummary({ id: 99, type: 'synchronized' })])
    })
    expect(result.current.collections).toEqual([])
    expect(result.current.loading).toBe(true)

    await act(async () => {
      resolveRefresh([makeApiCollectionSummary({ id: 42, type: 'synchronized' })])
    })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([42]))
    expect(result.current.loading).toBe(false)
  })

  it('shows cached rows immediately when revisiting a key, then its refreshed rows', async () => {
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, type: 'sequence' }),
    ])
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 2, type: 'synchronized' }),
    ])
    let resolveSequence!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSequence = resolve
        }),
    )
    const { result, rerender } = renderData({ type: 'sequence' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))

    rerender({ type: 'synchronized' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([2]))

    rerender({ type: 'sequence' })
    expect(result.current.collections.map((c) => c.id)).toEqual([1])
    expect(fetchCollectionsMock).toHaveBeenCalledTimes(3)
    await act(async () => {
      resolveSequence([makeApiCollectionSummary({ id: 3, type: 'sequence' })])
    })
    expect(result.current.collections.map((c) => c.id)).toEqual([3])
  })

  it('refetches exactly once when refreshToken changes without filter changes', async () => {
    const { rerender } = renderData({ type: 'sequence', refreshToken: 0 })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))

    rerender({ refreshToken: 1 })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({ type: 'sequence' })
  })

  it('polls every 30 seconds without loading and keeps rows after a silent failure', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary({ id: 1 })])
    const { result } = renderData({ backgroundRefresh: true })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.loading).toBe(false)
    expect(result.current.collections.map((c) => c.id)).toEqual([1])

    fetchCollectionsMock.mockRejectedValueOnce(new Error('poll failed'))
    await act(async () => {
      vi.advanceTimersByTime(30_000)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(fetchCollectionsMock).toHaveBeenCalledTimes(2)
    expect(fetchCollectionsMock).toHaveBeenLastCalledWith({}, { signal: expect.any(AbortSignal) })
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.collections.map((c) => c.id)).toEqual([1])
  })

  it('discards a poll response that resolves after a local remove', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary({ id: 1 })])
    let resolvePoll!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve
        }),
    )
    fetchCollectionsMock.mockResolvedValueOnce([])
    deleteCollectionMock.mockResolvedValueOnce(undefined)
    const { result } = renderData({ backgroundRefresh: true })
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      vi.advanceTimersByTime(30_000)
      await Promise.resolve()
    })
    const pollSignal = fetchCollectionsMock.mock.calls[1][1]?.signal

    await act(async () => {
      await result.current.remove(1)
    })
    expect(pollSignal?.aborted).toBe(true)
    expect(result.current.collections).toEqual([])

    await act(async () => {
      resolvePoll([makeApiCollectionSummary({ id: 1 })])
    })
    expect(result.current.collections).toEqual([])
  })

  it('drops cached rows for other keys after a local write', async () => {
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, type: 'sequence' }),
    ])
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 2, type: 'synchronized' }),
    ])
    fetchCollectionsMock.mockResolvedValueOnce([
      makeApiCollectionSummary({ id: 1, type: 'sequence' }),
    ])
    fetchCollectionsMock.mockResolvedValueOnce([])
    let resolveSynchronized!: (rows: ReturnType<typeof makeApiCollectionSummary>[]) => void
    fetchCollectionsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSynchronized = resolve
        }),
    )
    deleteCollectionMock.mockResolvedValueOnce(undefined)
    const { result, rerender } = renderData({ type: 'sequence' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))
    rerender({ type: 'synchronized' })
    await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([2]))
    rerender({ type: 'sequence' })
    await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(3))
    await act(async () => {
      await result.current.remove(1)
    })
    expect(result.current.collections).toEqual([])

    rerender({ type: 'synchronized' })
    expect(result.current.collections).toEqual([])
    expect(result.current.loading).toBe(true)
    await act(async () => {
      resolveSynchronized([makeApiCollectionSummary({ id: 3, type: 'synchronized' })])
    })
    expect(result.current.collections.map((c) => c.id)).toEqual([3])
  })

  it('full mode reports the row count as total and goes through fetchCollectionsPaged (#1631/#1619)', async () => {
    fetchCollectionsMock.mockResolvedValue([
      makeApiCollectionSummary({ id: 1 }),
      makeApiCollectionSummary({ id: 2 }),
    ])
    const { result } = renderData()
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.total).toBe(2)
    expect(fetchCollectionsPagedMock).toHaveBeenCalled()
  })

  describe('paged list mode (#1631)', () => {
    const renderPaged = (
      options: Partial<Parameters<typeof useCollectionsData>[0]> = {},
      user: User | null = makeUser(),
    ) => renderData({ listMode: 'paged', ...options }, user)

    it('requests page 1 with the default sort and reports X-Total-Count', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 40,
        etag: null,
        notModified: false,
      })
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(fetchCollectionsPagedMock).toHaveBeenCalledWith({
        sort: 'updated_at',
        direction: 'desc',
        page: 1,
        page_size: 25,
      })
      expect(fetchCollectionsMock).not.toHaveBeenCalled()
      expect(result.current.total).toBe(40)
      expect(result.current.collections.map((c) => c.id)).toEqual([1])
      expect(result.current.page).toBe(0)
      expect(result.current.pageSize).toBe(25)
      expect(result.current.sort).toEqual({ key: 'updated', direction: 'desc' })
    })

    it('setPage(2) requests page=3; filters, sort and page size reset to page 1', async () => {
      // Non-empty pages so the empty-page stepback does not fire (#1631).
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 7 })],
        total: 100,
        etag: null,
        notModified: false,
      })
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))

      act(() => result.current.setPage(2))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 3 }),
        ),
      )
      expect(result.current.page).toBe(2)

      act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, type: 'sequence' }))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1, type: 'sequence' }),
        ),
      )
      expect(result.current.page).toBe(0)

      act(() => result.current.setPage(1))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 2 }),
        ),
      )
      act(() => result.current.setSort({ key: 'name', direction: 'asc' }))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1, sort: 'name', direction: 'asc' }),
        ),
      )
      expect(result.current.page).toBe(0)

      act(() => result.current.setPage(1))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 2 }),
        ),
      )
      act(() => result.current.setPageSize(5))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1, page_size: 5 }),
        ),
      )
      expect(result.current.page).toBe(0)
      expect(result.current.pageSize).toBe(5)
    })

    it('serializes the q/visibility/category facets into the paged request', async () => {
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))
      act(() =>
        result.current.setFilters({
          ...DEFAULT_COLLECTION_FILTERS,
          q: 'skull',
          visibility: ['restricted', 'private'],
          categoryIds: [9, 4],
        }),
      )
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({
            q: 'skull',
            visibility: ['private', 'restricted'],
            category_ids: [4, 9],
          }),
        ),
      )
    })

    it('update replaces an on-page row in place instead of prepending (#1631)', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [
          makeApiCollectionSummary({ id: 1, name: 'A', version: 1 }),
          makeApiCollectionSummary({ id: 2, name: 'B', version: 1 }),
        ],
        total: 2,
        etag: null,
        notModified: false,
      })
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 2, name: 'B renamed', version: 2 }),
      )
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1, 2]))
      // Hang the follow-up reload so the optimistic placement is observable.
      fetchCollectionsPagedMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.update(2, { ...VALUES, name: 'B renamed' }, 1, null)
      })
      expect(result.current.collections.map((c) => c.id)).toEqual([1, 2])
      expect(result.current.collections[1]).toMatchObject({ id: 2, name: 'B renamed' })
    })

    it('update drops an on-page row that no longer matches the filters (#1631)', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [
          makeApiCollectionSummary({ id: 1, name: 'A', version: 1 }),
          makeApiCollectionSummary({ id: 2, name: 'B', version: 1 }),
        ],
        total: 2,
        etag: null,
        notModified: false,
      })
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.collections).toHaveLength(2))
      act(() =>
        result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, visibility: ['private'] }),
      )
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ visibility: ['private'] }),
        ),
      )
      fetchCollectionsPagedMock.mockImplementationOnce(() => new Promise(() => {}))
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, name: 'A renamed', visibility: 'restricted', version: 2 }),
      )

      await act(async () => {
        await result.current.update(1, { ...VALUES, name: 'A renamed' }, 1, null)
      })
      expect(result.current.collections.map((c) => c.id)).toEqual([2])
    })

    it('create never prepends a row to the paged list (#1631)', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 1,
        etag: null,
        notModified: false,
      })
      createCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 42, name: 'Skulls', type: 'sequence' }),
      )
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([1]))
      fetchCollectionsPagedMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.create(VALUES)
      })
      // Not prepended — the reload (mocked pending) places it by sort.
      expect(result.current.collections.map((c) => c.id)).toEqual([1])
      await waitFor(() => expect(fetchCollectionsPagedMock).toHaveBeenCalledTimes(2))
    })

    it('background refresh refetches the current page, not page 1', async () => {
      vi.useFakeTimers()
      Object.defineProperty(document, 'visibilityState', {
        value: 'visible',
        configurable: true,
      })
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 60,
        etag: null,
        notModified: false,
      })
      const { result } = renderPaged({ backgroundRefresh: true })
      await act(async () => {
        await Promise.resolve()
      })
      expect(result.current.loading).toBe(false)

      await act(async () => {
        result.current.setPage(2)
        await Promise.resolve()
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 3 }),
      )

      await act(async () => {
        vi.advanceTimersByTime(30_000)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 3 }),
        { signal: expect.any(AbortSignal) },
      )
      expect(result.current.total).toBe(60)
    })

    it('steps back to the last page when the server returns an empty page with rows behind', async () => {
      fetchCollectionsPagedMock
        .mockResolvedValueOnce({
          items: [makeApiCollectionSummary({ id: 1 })],
          total: 30,
          etag: null,
          notModified: false,
        })
        .mockResolvedValueOnce({ items: [], total: 25, etag: null, notModified: false })
        .mockResolvedValueOnce({
          items: [makeApiCollectionSummary({ id: 9 })],
          total: 25,
          etag: null,
          notModified: false,
        })
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))

      await act(async () => {
        result.current.setPage(1)
        await Promise.resolve()
      })
      // The empty second page (rows deleted under us) bounces back to page 1.
      await waitFor(() => expect(result.current.page).toBe(0))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page: 1 }),
        ),
      )
      await waitFor(() => expect(result.current.collections.map((c) => c.id)).toEqual([9]))
      expect(result.current.total).toBe(25)
    })

    it('reads and writes the shared rows-per-page preference key', async () => {
      const key = 'hrivpref:rows-per-page:collections:user:7'
      localStorage.setItem(key, '5')
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.pageSize).toBe(5)
      expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ page_size: 5 }),
      )

      await act(async () => {
        result.current.setPageSize(50)
        await Promise.resolve()
      })
      expect(localStorage.getItem(key)).toBe('50')
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ page_size: 50 }),
        ),
      )

      // Values outside ROWS_PER_PAGE_OPTIONS are rejected.
      act(() => result.current.setPageSize(7))
      expect(result.current.pageSize).toBe(50)
      expect(localStorage.getItem(key)).toBe('50')
    })

    it('requests the mapped sort key and direction', async () => {
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))
      act(() => result.current.setSort({ key: 'scope', direction: 'desc' }))
      await waitFor(() =>
        expect(fetchCollectionsPagedMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ sort: 'access_level', direction: 'desc' }),
        ),
      )
    })

    it("sends no If-None-Match on a key's first load, then revalidates with the stored ETag (#1619)", async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 1,
        etag: 'W/"collections-7-abc"',
        notModified: false,
      })
      const { result, rerender } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))
      // First load of a key is unconditional — no third argument.
      expect(fetchCollectionsPagedMock.mock.calls[0]).toHaveLength(1)

      rerender({ refreshToken: 1 })
      await waitFor(() => expect(fetchCollectionsPagedMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(fetchCollectionsPagedMock.mock.calls[1][2]).toEqual({
        ifNoneMatch: 'W/"collections-7-abc"',
      })
    })

    it('a 304 keeps the cached rows and total and stays non-error (#1619)', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 7,
        etag: 'W/"collections-7-abc"',
        notModified: false,
      })
      const { result, rerender } = renderPaged()
      await waitFor(() => expect(result.current.collections).toHaveLength(1))

      fetchCollectionsPagedMock.mockResolvedValue({
        items: [],
        total: 0,
        etag: 'W/"collections-7-abc"',
        notModified: true,
      })
      rerender({ refreshToken: 1 })
      await waitFor(() => expect(fetchCollectionsPagedMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.collections.map((c) => c.id)).toEqual([1])
      expect(result.current.total).toBe(7)
      expect(result.current.error).toBeNull()
    })

    it('sends no If-None-Match for an uncached key (#1619)', async () => {
      fetchCollectionsPagedMock.mockResolvedValue({
        items: [makeApiCollectionSummary({ id: 1 })],
        total: 30,
        etag: 'W/"collections-7-abc"',
        notModified: false,
      })
      const { result } = renderPaged()
      await waitFor(() => expect(result.current.loading).toBe(false))

      act(() => result.current.setPage(1))
      await waitFor(() => expect(fetchCollectionsPagedMock).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(result.current.loading).toBe(false))
      // Page 2 was never cached — its load is unconditional.
      expect(fetchCollectionsPagedMock.mock.calls[1]).toHaveLength(1)
      expect(result.current.collections.map((c) => c.id)).toEqual([1])
    })
  })

  it('does not poll when backgroundRefresh is false', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    const { result } = renderData({ backgroundRefresh: false })
    await act(async () => {
      await Promise.resolve()
    })

    await act(async () => {
      vi.advanceTimersByTime(30_000)
      await Promise.resolve()
    })
    expect(fetchCollectionsMock).toHaveBeenCalledTimes(1)
    expect(result.current.loading).toBe(false)
  })

  describe('detail', () => {
    it('loads the selected collection and clears the previous one while the next loads', async () => {
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, name: 'First' }))
      const { result, rerender } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.name).toBe('First'))
      expect(result.current.detailLoading).toBe(false)

      let resolveSecond: (api: ReturnType<typeof makeApiCollection>) => void = () => {}
      fetchCollectionMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve
          }),
      )
      rerender({ selectedCollectionId: 2 })
      expect(result.current.detailLoading).toBe(true)
      expect(result.current.detail).toBeNull()
      act(() => resolveSecond(makeApiCollection({ id: 2, name: 'Second' })))
      await waitFor(() => expect(result.current.detail?.name).toBe('Second'))
      expect(result.current.detailLoading).toBe(false)
    })

    it('maps a 404 to the not-found message and other errors to their detail', async () => {
      fetchCollectionMock.mockRejectedValueOnce(new ApiError(404, 'Not found'))
      const { result, rerender } = renderData({ selectedCollectionId: 9 })
      await waitFor(() => expect(result.current.detailError).toBe(COLLECTION_NOT_FOUND_MESSAGE))
      expect(result.current.detail).toBeNull()

      fetchCollectionMock.mockRejectedValueOnce(new ApiError(403, 'Boom'))
      rerender({ selectedCollectionId: 10 })
      await waitFor(() => expect(result.current.detailError).toBe('Boom'))

      fetchCollectionMock.mockRejectedValueOnce(new ApiError(500, 'stack trace'))
      rerender({ selectedCollectionId: 11 })
      await waitFor(() => expect(result.current.detailError).toBe('Failed to load collection.'))
    })

    it('resets detail state when the selection is cleared', async () => {
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1 }))
      const { result, rerender } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail).not.toBeNull())
      rerender({ selectedCollectionId: null })
      expect(result.current.detail).toBeNull()
      expect(result.current.detailError).toBeNull()
      expect(result.current.detailLoading).toBe(false)
    })

    it('loadCollection maps a fetched collection without touching detail state', async () => {
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 5, program_ids: [2] }))
      const { result } = renderData()
      const loaded = await result.current.loadCollection(5)
      expect(loaded).toMatchObject({ id: 5, programIds: [2] })
      expect(result.current.detail).toBeNull()
    })

    it('loadCollection refreshes the open detail when ids match (#1567)', async () => {
      // The detail view loads id 9…
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 9, name: 'Before' }))
      const { result } = renderData({ selectedCollectionId: 9 })
      await waitFor(() => expect(result.current.detail?.name).toBe('Before'))

      // …then a category filing refetches the same record — the open detail
      // picks up the moved state instead of going stale.
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 9, name: 'Before', category_id: 20, version: 6 }),
      )
      let loaded: Awaited<ReturnType<typeof result.current.loadCollection>> | undefined
      await act(async () => {
        loaded = await result.current.loadCollection(9)
      })
      expect(loaded?.categoryId).toBe(20)
      await waitFor(() => expect(result.current.detail?.categoryId).toBe(20))
      expect(result.current.detail?.version).toBe(6)
    })

    it('loadCollection does not regress the open detail to an older version (#1567)', async () => {
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 9, name: 'Current', version: 6 }),
      )
      const { result } = renderData({ selectedCollectionId: 9 })
      await waitFor(() => expect(result.current.detail?.version).toBe(6))

      // A refetch started before another write landed resolves last with
      // stale data — the detail must keep the newer record.
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 9, name: 'Stale', version: 5 }),
      )
      await act(async () => {
        await result.current.loadCollection(9)
      })
      expect(result.current.detail?.version).toBe(6)
      expect(result.current.detail?.name).toBe('Current')
    })

    it('loadCollection leaves a different open detail alone', async () => {
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 7, name: 'Open' }))
      const { result } = renderData({ selectedCollectionId: 7 })
      await waitFor(() => expect(result.current.detail?.id).toBe(7))

      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 9, name: 'Other' }))
      await act(async () => {
        await result.current.loadCollection(9)
      })
      expect(result.current.detail?.id).toBe(7)
    })
  })

  describe('mutations', () => {
    it('create posts an empty image list, prepends the result and refreshes in the background', async () => {
      createCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 42, name: 'Skulls', type: 'sequence' }),
      )
      const { result } = renderData()
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
      fetchCollectionsMock.mockRejectedValueOnce(new ApiError(403, 'Refresh failed'))

      let created: Awaited<ReturnType<typeof result.current.create>> | undefined
      await act(async () => {
        created = await result.current.create({
          ...VALUES,
          visibility: 'restricted',
          categoryId: 10,
          programIds: [1],
          groupIds: [10],
        })
      })
      expect(createCollectionMock).toHaveBeenCalledWith({
        name: 'Skulls',
        description: 'Frontal vs lateral',
        type: 'sequence',
        visibility: 'restricted',
        category_id: 10,
        image_ids: [],
        program_ids: [1],
        group_ids: [10],
      })
      expect(created).toMatchObject({ id: 42, name: 'Skulls' })
      expect(result.current.collections.map((c) => c.id)).toEqual([42])
      await waitFor(() => expect(result.current.error).toBe('Refresh failed'))
      expect(result.current.collections.map((c) => c.id)).toEqual([42])
    })

    it('create does not prepend a row hidden by the active filters', async () => {
      createCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 42, type: 'sequence' }))
      const { result, rerender } = renderData()
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(1))
      act(() => rerender({ type: 'synchronized' }))
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
      await act(async () => {
        await result.current.create({ ...VALUES, type: 'sequence' })
      })
      expect(result.current.collections).toEqual([])
    })

    it('update sends a diff against the baseline and replaces the row and detail', async () => {
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1, name: 'Old', version: 2 }),
        makeApiCollectionSummary({ id: 2, name: 'Other' }),
      ])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, name: 'Old', version: 2 }),
      )
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, name: 'New', version: 3 }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.name).toBe('Old'))
      await waitFor(() => expect(result.current.collections).toHaveLength(2))
      // Background refresh after the save hangs so the optimistic row is observable.
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      const baseline = makeCollection({
        id: 1,
        name: 'Old',
        description: 'Frontal vs lateral',
        visibility: 'private',
        version: 2,
      })
      await act(async () => {
        await result.current.update(
          1,
          { ...VALUES, name: 'New', type: 'synchronized' },
          2,
          baseline,
        )
      })
      expect(updateCollectionMock).toHaveBeenCalledWith(1, { name: 'New', version: 2 }, false)
      expect(result.current.detail).toMatchObject({ id: 1, name: 'New', version: 3 })
      expect(result.current.collections.map((c) => c.name)).toEqual(['New', 'Other'])
    })

    it('update propagates API errors without touching state', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, name: 'Old' })])
      updateCollectionMock.mockRejectedValueOnce(new ApiError(409, 'Stale'))
      const { result } = renderData()
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      await expect(result.current.update(1, VALUES, 1, null)).rejects.toBeInstanceOf(ApiError)
      expect(result.current.collections[0].name).toBe('Old')
    })

    it('remove drops the row and detail immediately, then refreshes', async () => {
      fetchCollectionsMock.mockResolvedValueOnce([
        makeApiCollectionSummary({ id: 1 }),
        makeApiCollectionSummary({ id: 2 }),
      ])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1 }))
      deleteCollectionMock.mockResolvedValueOnce(undefined)
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.collections).toHaveLength(2))
      await waitFor(() => expect(result.current.detail?.id).toBe(1))
      fetchCollectionsMock.mockResolvedValueOnce([makeApiCollectionSummary({ id: 2 })])
      await act(async () => {
        await result.current.remove(1)
      })
      expect(deleteCollectionMock).toHaveBeenCalledWith(1, false)
      expect(result.current.collections.map((c) => c.id)).toEqual([2])
      expect(result.current.detail).toBeNull()
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    })

    it('reorderImages applies the order optimistically and sends the whole list (#1416)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 5,
          images: [
            { id: 10, name: 'A' },
            { id: 11, name: 'B' },
            { id: 12, name: 'C' },
          ] as never,
        }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 6,
          images: [{ id: 12 }, { id: 10 }, { id: 11 }] as never,
        }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() =>
        expect(result.current.detail?.images.map((i) => i.id)).toEqual([10, 11, 12]),
      )

      let reorderPromise!: Promise<unknown>
      await act(async () => {
        reorderPromise = result.current.reorderImages(1, [12, 10, 11])
      })
      // Optimistic order is visible before the PUT resolves.
      expect(result.current.detail?.images.map((i) => i.id)).toEqual([12, 10, 11])
      await act(async () => {
        await reorderPromise
      })
      expect(replaceCollectionImagesMock).toHaveBeenCalledWith(
        1,
        {
          image_ids: [12, 10, 11],
          version: 5,
        },
        false,
      )
      expect(result.current.detail?.images.map((i) => i.id)).toEqual([12, 10, 11])
      expect(result.current.detail?.version).toBe(6)
    })

    it('reorderImages rolls detail back and propagates API errors', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 5,
          images: [{ id: 10 }, { id: 11 }] as never,
        }),
      )
      replaceCollectionImagesMock.mockRejectedValueOnce(new ApiError(409, 'Stale'))
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.images.map((i) => i.id)).toEqual([10, 11]))

      await expect(result.current.reorderImages(1, [11, 10])).rejects.toBeInstanceOf(ApiError)
      expect(result.current.detail?.images.map((i) => i.id)).toEqual([10, 11])
    })

    it('serializes overlapping reorders so the second PUT sees the new version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 5,
          images: [{ id: 10 }, { id: 11 }, { id: 12 }] as never,
        }),
      )
      let resolveFirst!: (value: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve
            }),
        )
        .mockResolvedValueOnce(
          makeApiCollection({
            id: 1,
            version: 7,
            images: [{ id: 12 }, { id: 11 }, { id: 10 }] as never,
          }),
        )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      // Two drops land while the first PUT is still in flight.
      let first!: Promise<unknown>
      let second!: Promise<unknown>
      await act(async () => {
        first = result.current.reorderImages(1, [12, 10, 11])
        second = result.current.reorderImages(1, [12, 11, 10])
      })
      expect(replaceCollectionImagesMock).toHaveBeenCalledTimes(1)

      await act(async () => {
        resolveFirst(
          makeApiCollection({
            id: 1,
            version: 6,
            images: [{ id: 12 }, { id: 10 }, { id: 11 }] as never,
          }),
        )
        await first
      })
      // The second PUT runs only now, carrying the first call's new version.
      await act(async () => {
        await second
      })
      expect(replaceCollectionImagesMock).toHaveBeenNthCalledWith(
        2,
        1,
        {
          image_ids: [12, 11, 10],
          version: 6,
        },
        false,
      )
      expect(result.current.detail?.images.map((i) => i.id)).toEqual([12, 11, 10])
      expect(result.current.detail?.version).toBe(7)
    })

    it('a queued reorder still persists but never overwrites another open detail', async () => {
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1 }),
        makeApiCollectionSummary({ id: 2 }),
      ])
      fetchCollectionMock
        .mockResolvedValueOnce(
          makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }, { id: 11 }] as never }),
        )
        .mockResolvedValueOnce(makeApiCollection({ id: 2, name: 'Second', images: [] as never }))
      let resolveFirst!: (value: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve
            }),
        )
        .mockResolvedValueOnce(
          makeApiCollection({ id: 1, version: 7, images: [{ id: 11 }, { id: 10 }] as never }),
        )
      const { result, rerender } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.id).toBe(1))

      let first!: Promise<unknown>
      let second!: Promise<unknown>
      await act(async () => {
        first = result.current.reorderImages(1, [11, 10])
        second = result.current.reorderImages(1, [11, 10])
      })
      // Navigate to collection 2 while both PUTs are queued/in flight.
      rerender({ selectedCollectionId: 2 })
      await waitFor(() => expect(result.current.detail?.id).toBe(2))

      await act(async () => {
        resolveFirst(
          makeApiCollection({ id: 1, version: 6, images: [{ id: 11 }, { id: 10 }] as never }),
        )
        await first
      })
      await act(async () => {
        await second
      })
      // Both PUTs persisted collection 1's reorder…
      expect(replaceCollectionImagesMock).toHaveBeenCalledTimes(2)
      expect(replaceCollectionImagesMock).toHaveBeenNthCalledWith(
        2,
        1,
        {
          image_ids: [11, 10],
          version: 6,
        },
        false,
      )
      // …but collection 2's open detail was never displaced.
      expect(result.current.detail?.id).toBe(2)
      expect(result.current.detail?.name).toBe('Second')
    })

    it('reorderImages refuses to run before the detail has loaded', async () => {
      const { result } = renderData()
      await expect(result.current.reorderImages(1, [1])).rejects.toThrow(
        'The collection is not loaded.',
      )
      expect(replaceCollectionImagesMock).not.toHaveBeenCalled()
    })

    it('persists and renews duplicate-image members without losing their slot identities', async () => {
      const images = [11, 12].map((id) => ({
        id: 100,
        name: 'Slide',
        active: true,
        thumb: '/image.jpg',
        tile_sources: '/image.dzi',
        category_id: 1,
        copyright: null,
        description: null,
        sort_order: 0,
        version: 1,
        created_at: null,
        updated_at: null,
        metadata_extra: null,
        width: null,
        height: null,
        file_size: null,
        slot: { id, viewport_state: null, label: 'Study ' + id, thumb: '/crop-' + id + '.jpg' },
      }))
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 5, images }))
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, images: [...images].reverse() }),
      )
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 7, images: [...images].reverse() }),
      )
      const { result } = renderData({ selectedCollectionId: 1, markersEnabled: true })
      await waitFor(() => expect(result.current.detail?.images.length).toBe(2))
      const members = [...result.current.detail!.images].reverse()
      await act(async () => {
        await result.current.reorderImages(1, [12, 11], members)
      })
      expect(replaceCollectionImagesMock).toHaveBeenCalledWith(
        1,
        {
          version: 5,
          slots: [
            { id: 12, image_id: 100 },
            { id: 11, image_id: 100 },
          ],
        },
        false,
      )
      const viewports = { '11': { x: 0.2, y: 0.4, zoom: 2 }, '12': { x: 0.8, y: 0.4, zoom: 3 } }
      await act(async () => {
        await result.current.saveViewport(1, {}, viewports)
      })
      expect(saveCollectionViewportMock).toHaveBeenCalledWith(
        1,
        {
          version: 6,
          viewport_state: {},
          slot_viewports: viewports,
        },
        false,
      )
      act(() => result.current.renewCollectionImage(1, { ...images[0], thumb: '/renewed.jpg' }))
      expect(result.current.detail!.images.map((image) => image.slot?.id)).toEqual([12, 11])
      expect(result.current.detail!.images.every((image) => image.thumb === '/renewed.jpg')).toBe(
        true,
      )
    })

    it('saveViewport sends the whole state with version and updates detail (#1417)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      const viewportState = {
        '10': { zoom: 2, x: 0.4, y: 0.4, rotation: 0 },
        '11': { zoom: 3, x: 0.6, y: 0.5, rotation: 45 },
      }
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, viewport_state: viewportState }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      await act(async () => {
        await result.current.saveViewport(1, viewportState)
      })
      expect(saveCollectionViewportMock).toHaveBeenCalledWith(
        1,
        {
          viewport_state: viewportState,
          version: 5,
        },
        false,
      )
      expect(result.current.detail?.viewportState).toEqual(viewportState)
      expect(result.current.detail?.version).toBe(6)
    })

    it('saveViewport queues behind an in-flight reorder and uses its version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 5,
          images: [{ id: 10 }, { id: 11 }] as never,
        }),
      )
      let resolveReorder!: (value: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveReorder = resolve
          }),
      )
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 7, viewport_state: { '10': { zoom: 2 } } }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      let reorderPromise!: Promise<unknown>
      let savePromise!: Promise<unknown>
      await act(async () => {
        reorderPromise = result.current.reorderImages(1, [11, 10])
        savePromise = result.current.saveViewport(1, { '10': { zoom: 2 } })
      })
      // The viewport PUT waits for the reorder PUT to settle.
      expect(saveCollectionViewportMock).not.toHaveBeenCalled()
      await act(async () => {
        resolveReorder(
          makeApiCollection({
            id: 1,
            version: 6,
            images: [{ id: 11 }, { id: 10 }] as never,
          }),
        )
        await reorderPromise
      })
      await act(async () => {
        await savePromise
      })
      expect(saveCollectionViewportMock).toHaveBeenCalledWith(
        1,
        {
          viewport_state: { '10': { zoom: 2 } },
          version: 6,
        },
        false,
      )
      expect(result.current.detail?.version).toBe(7)
    })

    it('saveViewport after a collection edit uses the edited version, not the queued one', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 5 }))
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, viewport_state: { '10': { zoom: 2 } } }),
      )
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, name: 'Renamed', version: 7 }),
      )
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 8, viewport_state: { '10': { zoom: 3 } } }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      await act(async () => {
        await result.current.saveViewport(1, { '10': { zoom: 2 } })
      })
      expect(saveCollectionViewportMock).toHaveBeenLastCalledWith(
        1,
        {
          viewport_state: { '10': { zoom: 2 } },
          version: 5,
        },
        false,
      )
      await act(async () => {
        await result.current.update(1, { ...VALUES, name: 'Renamed' }, 6, null)
      })
      await act(async () => {
        await result.current.saveViewport(1, { '10': { zoom: 3 } })
      })
      // The second save must not reuse the first save's queued version 6.
      expect(saveCollectionViewportMock).toHaveBeenLastCalledWith(
        1,
        {
          viewport_state: { '10': { zoom: 3 } },
          version: 7,
        },
        false,
      )
    })

    it('reorderImages after a collection edit uses the edited version, not the queued one', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, images: [{ id: 11 }, { id: 10 }] as never }),
      )
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, name: 'Renamed', version: 7 }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 8, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      await act(async () => {
        await result.current.reorderImages(1, [11, 10])
      })
      await act(async () => {
        await result.current.update(1, { ...VALUES, name: 'Renamed' }, 6, null)
      })
      await act(async () => {
        await result.current.reorderImages(1, [10, 11])
      })
      expect(replaceCollectionImagesMock).toHaveBeenLastCalledWith(
        1,
        {
          image_ids: [10, 11],
          version: 7,
        },
        false,
      )
    })

    it('saveViewport never displaces another open detail', async () => {
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1 }),
        makeApiCollectionSummary({ id: 2 }),
      ])
      fetchCollectionMock
        .mockResolvedValueOnce(makeApiCollection({ id: 1, version: 5 }))
        .mockResolvedValueOnce(makeApiCollection({ id: 2, name: 'Second' }))
      saveCollectionViewportMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, viewport_state: { '10': { zoom: 2 } } }),
      )
      const { result, rerender } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.id).toBe(1))

      let savePromise!: Promise<unknown>
      await act(async () => {
        savePromise = result.current.saveViewport(1, { '10': { zoom: 2 } })
      })
      rerender({ selectedCollectionId: 2 })
      await waitFor(() => expect(result.current.detail?.id).toBe(2))
      await act(async () => {
        await savePromise
      })
      // Collection 1's save persisted but collection 2's detail stayed.
      expect(saveCollectionViewportMock).toHaveBeenCalledWith(
        1,
        {
          viewport_state: { '10': { zoom: 2 } },
          version: 5,
        },
        false,
      )
      expect(result.current.detail?.id).toBe(2)
      expect(result.current.detail?.name).toBe('Second')
    })

    it('saveViewport refuses to run before the detail has loaded', async () => {
      const { result } = renderData()
      await expect(result.current.saveViewport(1, {})).rejects.toThrow(
        'The collection is not loaded.',
      )
      expect(saveCollectionViewportMock).not.toHaveBeenCalled()
    })

    it('renewCollectionImage swaps the member record inside detail', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.images).toHaveLength(2))

      act(() => {
        result.current.renewCollectionImage(1, {
          id: 11,
          name: 'Renewed',
          thumb: '/thumbs/new.jpg?token=x',
          tile_sources: '/tiles/new.dzi?token=x',
        } as never)
      })
      const renewed = result.current.detail?.images.find((i) => i.id === 11)
      expect(renewed?.name).toBe('Renewed')
      expect(renewed?.thumb).toContain('token=x')
      // Other members untouched.
      expect(result.current.detail?.images[0].id).toBe(10)
    })

    it('transfer posts the program id with the detail version and updates row + detail (#1531)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      transferCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 4,
          owners: [{ program_id: 2, name: 'Ultrasound' }],
        }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.transfer(1, 2)
      })
      expect(transferCollectionMock).toHaveBeenCalledWith(1, { program_id: 2, version: 3 }, false)
      expect(result.current.detail).toMatchObject({
        id: 1,
        version: 4,
        owners: [{ kind: 'program', programId: 2, name: 'Ultrasound' }],
      })
      expect(result.current.collections[0].owners).toEqual([
        { kind: 'program', programId: 2, name: 'Ultrasound' },
      ])
    })

    it('transfer fetches the record for its version when the collection is not open', async () => {
      // Card-level reassignment (e.g. an orphaned row): no detail is loaded, so
      // the hook fetches the freshest record before posting.
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 5, owners: [] })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 5, owners: [], version: 7 }),
      )
      transferCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 5, version: 8, owners: [{ program_id: 3, name: 'Anatomy' }] }),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.transfer(5, 3)
      })
      expect(fetchCollectionMock).toHaveBeenCalledWith(5, false)
      expect(transferCollectionMock).toHaveBeenCalledWith(5, { program_id: 3, version: 7 }, false)
      expect(result.current.collections[0].owners).toEqual([
        { kind: 'program', programId: 3, name: 'Anatomy' },
      ])
      expect(result.current.detail).toBeNull()
    })

    it('transfer drops the row when the new owner no longer matches the filters', async () => {
      // Under `mine`, transferring my collection to a program removes it.
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 1 }))
      transferCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, owners: [{ program_id: 2, name: 'Ultrasound' }] }),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, mine: true }))
      // Let the filter-triggered reload settle (the mock ignores `mine` and
      // returns the row again), then hang the transfer-triggered refresh so
      // the client-side filter decision is what's under test.
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledWith({ mine: true }))
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.transfer(1, 2)
      })
      expect(result.current.collections).toHaveLength(0)
    })

    it('saveOwners drops an assigned row from the orphaned-filtered list', async () => {
      // Under the admin `orphaned` facet, assigning a user owner removes the row.
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 5, owners: [] })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 5, owners: [], version: 1 }),
      )
      replaceCollectionOwnersMock.mockResolvedValueOnce(
        makeApiCollection({ id: 5, version: 2, owners: [{ user_id: 9, name: 'New owner' }] }),
      )
      const { result } = renderData({ accessLevelsEnabled: true }, makeUser({ role: 'admin' }))
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      act(() => result.current.setFilters({ ...DEFAULT_COLLECTION_FILTERS, owner: 'orphaned' }))
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledWith({ orphaned: true }))
      await waitFor(() => expect(result.current.collections).toHaveLength(1))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.saveOwners(5, [9])
      })
      // An orphaned Private row is elevated for the admin — the owners
      // write carries admin_access even without the opt-in toggle.
      expect(replaceCollectionOwnersMock).toHaveBeenCalledWith(
        5,
        {
          user_ids: [9],
          version: 1,
        },
        true,
      )
      expect(result.current.collections).toHaveLength(0)
    })

    it('transfer queues behind an in-flight reorder and sends its fresh version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 1, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      let resolveReorder!: (c: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveReorder = resolve
          }),
      )
      transferCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 3, owners: [{ program_id: 2, name: 'Ultrasound' }] }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(1))

      let reorderPromise!: Promise<unknown>
      let transferPromise!: Promise<unknown>
      await act(async () => {
        reorderPromise = result.current.reorderImages(1, [11, 10])
        transferPromise = result.current.transfer(1, 2)
      })
      // The transfer must not post until the reorder's version bump lands.
      expect(transferCollectionMock).not.toHaveBeenCalled()
      await act(async () => {
        resolveReorder(makeApiCollection({ id: 1, version: 2 }))
        await reorderPromise
        await transferPromise
      })
      expect(transferCollectionMock).toHaveBeenCalledWith(1, { program_id: 2, version: 2 }, false)
    })

    it('transfer propagates API errors without touching state', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 1 }))
      transferCollectionMock.mockRejectedValueOnce(new ApiError(403, 'Not yours to give'))
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.id).toBe(1))

      await expect(result.current.transfer(1, 2)).rejects.toBeInstanceOf(ApiError)
      expect(result.current.collections[0].owners).toEqual([
        { kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' },
      ])
    })

    it('transfer merges the 409 conflict record so a retry sends the fresh version', async () => {
      // Bob bumps the open collection to v4 behind Alice's back; her first
      // attempt 409s and the fresh record replaces detail + list state, so
      // the retry carries v4 rather than failing on v3 again.
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      transferCollectionMock
        .mockRejectedValueOnce(new ApiError(409, 'Stale', makeApiCollection({ id: 1, version: 4 })))
        .mockResolvedValueOnce(
          makeApiCollection({
            id: 1,
            version: 5,
            owners: [{ program_id: 2, name: 'Ultrasound' }],
          }),
        )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await expect(result.current.transfer(1, 2)).rejects.toBeInstanceOf(ApiError)
      })
      expect(result.current.detail?.version).toBe(4)
      expect(result.current.collections[0].version).toBe(4)

      await act(async () => {
        await result.current.transfer(1, 2)
      })
      expect(transferCollectionMock).toHaveBeenLastCalledWith(
        1,
        {
          program_id: 2,
          version: 4,
        },
        false,
      )
      expect(result.current.detail?.version).toBe(5)
    })

    it('saveOwners PUTs the user-owner set with the resolved version (#1531)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      replaceCollectionOwnersMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 4,
          owners: [
            { user_id: 7, name: 'Ada Lovelace' },
            { user_id: 9, name: 'New co-owner' },
          ],
        }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.saveOwners(1, [7, 9])
      })
      expect(replaceCollectionOwnersMock).toHaveBeenCalledWith(
        1,
        {
          user_ids: [7, 9],
          version: 3,
        },
        false,
      )
      expect(result.current.detail?.owners).toEqual([
        { kind: 'user', userId: 7, name: 'Ada Lovelace' },
        { kind: 'user', userId: 9, name: 'New co-owner' },
      ])
      expect(result.current.collections[0].owners).toHaveLength(2)
    })

    it('saveOwners merges the 409 conflict record so a retry sends the fresh version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      replaceCollectionOwnersMock
        .mockRejectedValueOnce(new ApiError(409, 'Stale', makeApiCollection({ id: 1, version: 4 })))
        .mockResolvedValueOnce(
          makeApiCollection({ id: 1, version: 5, owners: [{ user_id: 9, name: 'New' }] }),
        )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await expect(result.current.saveOwners(1, [9])).rejects.toBeInstanceOf(ApiError)
      })
      expect(result.current.detail?.version).toBe(4)

      await act(async () => {
        await result.current.saveOwners(1, [9])
      })
      expect(replaceCollectionOwnersMock).toHaveBeenLastCalledWith(
        1,
        {
          user_ids: [9],
          version: 4,
        },
        false,
      )
    })

    it('saveOwners propagates the orphan guard without touching state', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 1 }))
      replaceCollectionOwnersMock.mockRejectedValueOnce(
        new ApiError(422, 'A collection must keep at least one owner'),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.id).toBe(1))

      await expect(result.current.saveOwners(1, [])).rejects.toBeInstanceOf(ApiError)
      expect(result.current.collections[0].owners).toEqual([
        { kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' },
      ])
    })

    it('setHidden PATCHes the flag with the detail version and updates row + detail (#1559)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, hidden: true }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.setHidden(1, true)
      })
      expect(updateCollectionMock).toHaveBeenCalledWith(1, { hidden: true, version: 3 }, false)
      expect(result.current.detail?.hidden).toBe(true)
      expect(result.current.collections[0].hidden).toBe(true)
    })

    it('setHidden merges the 409 conflict record so a retry sends the fresh version (#1559)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      updateCollectionMock
        .mockRejectedValueOnce(new ApiError(409, 'Stale', makeApiCollection({ id: 1, version: 4 })))
        .mockResolvedValueOnce(makeApiCollection({ id: 1, version: 5, hidden: true }))
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementation(() => new Promise(() => {}))

      await act(async () => {
        await expect(result.current.setHidden(1, true)).rejects.toBeInstanceOf(ApiError)
      })
      expect(result.current.detail?.version).toBe(4)

      await act(async () => {
        await result.current.setHidden(1, true)
      })
      expect(updateCollectionMock).toHaveBeenLastCalledWith(1, { hidden: true, version: 4 }, false)
      expect(result.current.detail?.hidden).toBe(true)
    })

    it('saves a custom thumbnail through the versioned collection write', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, has_custom_cover: true, cover_thumb: '/cover' }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      const cover = 'data:image/png;base64,cGhvdG8='
      await act(async () => {
        await result.current.setCoverImage(1, null, false, cover)
      })
      expect(updateCollectionMock).toHaveBeenCalledWith(
        1,
        { custom_cover: cover, version: 3 },
        false,
      )
      expect(result.current.detail?.hasCustomCover).toBe(true)
      expect(result.current.detail?.coverThumb).toBe('/cover')
    })

    it('setCoverImage PATCHes the pinned member with the detail version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, cover_image_id: 12 }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.setCoverImage(1, 12)
      })
      expect(updateCollectionMock).toHaveBeenCalledWith(
        1,
        {
          cover_image_id: 12,
          cover_blank: false,
          version: 3,
        },
        false,
      )
      expect(result.current.detail?.coverImageId).toBe(12)
      expect(result.current.collections[0].coverImageId).toBe(12)
    })

    it('setCoverImage blank=true PATCHes the explicit no-cover state', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      updateCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, cover_image_id: null, cover_blank: true }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementationOnce(() => new Promise(() => {}))

      await act(async () => {
        await result.current.setCoverImage(1, null, true)
      })
      expect(updateCollectionMock).toHaveBeenCalledWith(
        1,
        {
          cover_image_id: null,
          cover_blank: true,
          version: 3,
        },
        false,
      )
      expect(result.current.detail?.coverBlank).toBe(true)
    })

    it('setCoverImage null clears the pin and merges a 409 record for retry', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 3, cover_image_id: 12 }),
      )
      updateCollectionMock
        .mockRejectedValueOnce(new ApiError(409, 'Stale', makeApiCollection({ id: 1, version: 4 })))
        .mockResolvedValueOnce(makeApiCollection({ id: 1, version: 5, cover_image_id: null }))
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      fetchCollectionsMock.mockImplementation(() => new Promise(() => {}))

      await act(async () => {
        await expect(result.current.setCoverImage(1, null)).rejects.toBeInstanceOf(ApiError)
      })
      expect(result.current.detail?.version).toBe(4)

      await act(async () => {
        await result.current.setCoverImage(1, null)
      })
      expect(updateCollectionMock).toHaveBeenLastCalledWith(
        1,
        {
          cover_image_id: null,
          cover_blank: false,
          version: 4,
        },
        false,
      )
      expect(result.current.detail?.coverImageId).toBeNull()
    })
  })

  describe('move (#1529)', () => {
    it('posts the category with the given version and updates row + open detail', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      moveCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, category_id: 8 }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      // The follow-up reload returns the post-move list.
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1, version: 4, category_id: 8 }),
      ])

      let moved: unknown
      await act(async () => {
        moved = await result.current.move(1, 8, 3)
      })
      expect(moveCollectionMock).toHaveBeenCalledWith(1, { category_id: 8, version: 3 }, false)
      expect(result.current.detail).toMatchObject({ id: 1, version: 4, categoryId: 8 })
      expect(result.current.collections[0]).toMatchObject({ id: 1, version: 4, categoryId: 8 })
      expect(moved).toMatchObject({ id: 1, version: 4 })
      // A move reloads the list (#1631) — the ancestor-aware category
      // facet cannot be mirrored locally.
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    })

    it('moves to the root with a null category and leaves another open detail alone', async () => {
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1, category_id: 8 }),
        makeApiCollectionSummary({ id: 2, category_id: 8 }),
      ])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 2, version: 2 }))
      moveCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 6, category_id: null }),
      )
      const { result } = renderData({ selectedCollectionId: 2 })
      await waitFor(() => expect(result.current.detail?.id).toBe(2))
      fetchCollectionsMock.mockResolvedValue([
        makeApiCollectionSummary({ id: 1, version: 6, category_id: null }),
        makeApiCollectionSummary({ id: 2, category_id: 8 }),
      ])

      await act(async () => {
        await result.current.move(1, null, 5)
      })
      expect(moveCollectionMock).toHaveBeenCalledWith(1, { category_id: null, version: 5 }, false)
      expect(result.current.detail).toMatchObject({ id: 2, version: 2 })
      expect(result.current.collections[0]).toMatchObject({ id: 1, version: 6, categoryId: null })
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    })

    it('serializes moves behind in-flight viewer writes so the queued version wins', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1 })])
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      let resolveReorder!: (value: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveReorder = resolve
        }),
      )
      moveCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 7, category_id: 8 }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      let movePromise!: Promise<unknown>
      await act(async () => {
        // The reorder is in flight with version 5; the move was requested
        // with the same (now-stale-once-the-reorder-lands) version.
        void result.current.reorderImages(1, [11, 10])
        movePromise = result.current.move(1, 8, 5)
      })
      await act(async () => {
        resolveReorder(
          makeApiCollection({ id: 1, version: 6, images: [{ id: 11 }, { id: 10 }] as never }),
        )
        await movePromise
      })
      // The queue-carried record (v6) beats the version the dialog captured.
      expect(moveCollectionMock).toHaveBeenCalledWith(1, { category_id: 8, version: 6 }, false)
      expect(result.current.detail).toMatchObject({ id: 1, version: 7, categoryId: 8 })
    })

    it('merges the 409 conflict record so a retry sends the fresh version', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValueOnce(makeApiCollection({ id: 1, version: 3 }))
      moveCollectionMock
        .mockRejectedValueOnce(
          new ApiError(409, 'Stale version', makeApiCollection({ id: 1, version: 7 })),
        )
        .mockResolvedValueOnce(makeApiCollection({ id: 1, version: 8, category_id: 8 }))
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))
      // The follow-up reload (#1631) returns the post-conflict list.
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 7 })])

      await act(async () => {
        await expect(result.current.move(1, 8, 3)).rejects.toBeInstanceOf(ApiError)
      })
      // The authoritative record replaced the stale detail and list row.
      expect(result.current.detail?.version).toBe(7)
      expect(result.current.collections[0]?.version).toBe(7)

      await act(async () => {
        await result.current.move(1, 8, result.current.detail!.version)
      })
      expect(moveCollectionMock).toHaveBeenLastCalledWith(
        1,
        {
          category_id: 8,
          version: 7,
        },
        false,
      )
      expect(result.current.detail).toMatchObject({ id: 1, version: 8, categoryId: 8 })
    })

    it('reloads the list after merging a 409 conflict record (#1631)', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      moveCollectionMock.mockRejectedValueOnce(
        new ApiError(409, 'Stale version', makeApiCollection({ id: 1, version: 7 })),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.collections).toHaveLength(1))

      await act(async () => {
        await expect(result.current.move(1, 8, 3)).rejects.toBeInstanceOf(ApiError)
      })
      // The merged conflict could change facet membership (e.g. the
      // ancestor-aware category filter), so the list is reloaded.
      await waitFor(() => expect(fetchCollectionsMock).toHaveBeenCalledTimes(2))
    })
  })

  describe('addImages / removeImages (#1530)', () => {
    it('addImages PUTs existing + new ids and merges the record into detail and the list row', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValue(
        makeApiCollection({ id: 1, version: 3, images: [{ id: 10 } as never] }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 4, images: [{ id: 10 }, { id: 42 }] as never }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(3))

      let added: { status: string } | undefined
      await act(async () => {
        added = await result.current.addImages(1, [42])
      })

      expect(added?.status).toBe('added')
      expect(replaceCollectionImagesMock).toHaveBeenCalledWith(
        1,
        {
          image_ids: [10, 42],
          version: 3,
        },
        false,
      )
      expect(result.current.detail).toMatchObject({ id: 1, version: 4 })
      expect(result.current.collections[0]).toMatchObject({ id: 1, version: 4 })
    })

    it('addImages returns already/full without a PUT and still refreshes the record', async () => {
      fetchCollectionsMock.mockResolvedValue([makeApiCollectionSummary({ id: 1, version: 3 })])
      fetchCollectionMock.mockResolvedValue(
        makeApiCollection({ id: 1, version: 3, images: [{ id: 42 } as never] }),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.loading).toBe(false))

      let status: string | undefined
      await act(async () => {
        status = (await result.current.addImages(1, [42])).status
      })

      expect(status).toBe('already')
      expect(replaceCollectionImagesMock).not.toHaveBeenCalled()
      // The fetched record still replaces the stale summary row.
      expect(result.current.collections[0]).toMatchObject({ id: 1, version: 3 })
    })

    it('applies the student sequence capacity in addImages', async () => {
      fetchCollectionMock.mockResolvedValue(
        makeApiCollection({
          id: 1,
          type: 'sequence',
          version: 3,
          images: Array.from({ length: 20 }, (_, i) => ({ id: i + 1 }) as never),
        }),
      )
      const { result } = renderData({}, makeUser({ role: 'student' }))
      await waitFor(() => expect(result.current.loading).toBe(false))

      let status: string | undefined
      await act(async () => {
        status = (await result.current.addImages(1, [21])).status
      })

      expect(status).toBe('full')
      expect(replaceCollectionImagesMock).not.toHaveBeenCalled()
    })

    it('removeImages PUTs the list minus removed ids (drop-add undo)', async () => {
      fetchCollectionMock.mockResolvedValue(
        makeApiCollection({
          id: 1,
          version: 4,
          images: [{ id: 10 }, { id: 42 }] as never[],
        }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }] as never[] }),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.loading).toBe(false))

      let updated: unknown
      await act(async () => {
        updated = await result.current.removeImages(1, [42])
      })

      expect(replaceCollectionImagesMock).toHaveBeenCalledWith(
        1,
        {
          image_ids: [10],
          version: 4,
        },
        false,
      )
      expect(updated).toMatchObject({ id: 1, version: 5 })
    })

    it('serializes a drop-add behind an in-flight reorder so the add sees the post-write state', async () => {
      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 5, images: [{ id: 10 }, { id: 11 }] as never }),
      )
      let resolveReorder!: (value: ReturnType<typeof makeApiCollection>) => void
      replaceCollectionImagesMock.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveReorder = resolve
        }),
      )
      const { result } = renderData({ selectedCollectionId: 1 })
      await waitFor(() => expect(result.current.detail?.version).toBe(5))

      let addPromise!: Promise<{ status: string }>
      await act(async () => {
        void result.current.reorderImages(1, [11, 10])
        addPromise = result.current.addImages(1, [42])
      })
      // The add's internal fetch must not have run yet — it waits on the queue.
      expect(fetchCollectionMock).toHaveBeenCalledTimes(1)

      fetchCollectionMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 6,
          images: [{ id: 11 }, { id: 10 }] as never[],
        }),
      )
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({
          id: 1,
          version: 7,
          images: [{ id: 11 }, { id: 10 }, { id: 42 }] as never[],
        }),
      )
      await act(async () => {
        resolveReorder(
          makeApiCollection({ id: 1, version: 6, images: [{ id: 11 }, { id: 10 }] as never }),
        )
        await addPromise
      })
      // The queued add fetched the post-reorder record (v6) and PUTed on it.
      expect(replaceCollectionImagesMock).toHaveBeenLastCalledWith(
        1,
        {
          image_ids: [11, 10, 42],
          version: 6,
        },
        false,
      )
      expect(result.current.detail).toMatchObject({ id: 1, version: 7 })
    })

    it('removeImages with a base record skips the fetch and PUTs at the base version', async () => {
      // The Browse undo pins the post-add record: the write conflicts if
      // another editor's change landed in between instead of rebasing (#1530).
      const base = makeCollection({
        id: 1,
        version: 6,
        images: [makeImage({ id: 10 }), makeImage({ id: 42 })],
      })
      replaceCollectionImagesMock.mockResolvedValueOnce(
        makeApiCollection({ id: 1, version: 7, images: [{ id: 10 }] as never[] }),
      )
      const { result } = renderData()
      await waitFor(() => expect(result.current.loading).toBe(false))
      const fetchesBefore = fetchCollectionMock.mock.calls.length

      await act(async () => {
        await result.current.removeImages(1, [42], base)
      })

      expect(fetchCollectionMock.mock.calls.length).toBe(fetchesBefore)
      expect(replaceCollectionImagesMock).toHaveBeenCalledWith(
        1,
        {
          image_ids: [10],
          version: 6,
        },
        false,
      )
    })
  })
})
