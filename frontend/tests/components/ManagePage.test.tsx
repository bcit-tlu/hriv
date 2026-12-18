import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchImages: vi.fn(),
    fetchImageCollectionsMap: vi.fn(),
    fetchLinkedElsewhere: vi.fn(),
    updateImage: vi.fn(),
    deleteImage: vi.fn(),
    replaceImage: vi.fn(),
    bulkUpdateImages: vi.fn(),
    bulkDeleteImages: vi.fn(),
    listSourceImages: vi.fn(),
    fetchCollections: vi.fn().mockResolvedValue([]),
  }
})

import {
  bulkUpdateImages,
  fetchImages,
  fetchImageCollectionsMap,
  fetchLinkedElsewhere,
  listSourceImages,
  updateImage,
} from '../../src/api'
import type { ApiImage } from '../../src/api'
import type { Group, Program } from '../../src/types'
import { makeCategory, makeCollectionSummary } from '../helpers/fixtures'
import ManagePage from '../../src/components/ManagePage'
import { resetCategoryTreeExpansionPreferencesForTests } from '../../src/useCategoryTreeExpansionPreferences'

const programs: Program[] = [
  { id: 1, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
]

const groups: Group[] = [
  {
    id: 7,
    name: 'Lab A2',
    description: null,
    createdByUserId: 1,
    memberIds: [],
    instructorIds: [1],
    createdAt: '',
    updatedAt: '',
  },
]

const categories = [
  makeCategory({
    id: 10,
    label: 'Microscopy',
    programIds: [1],
    groupIds: [7],
  }),
]

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('ManagePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    localStorage.setItem('hriv_user', JSON.stringify({ id: 1 }))
    resetCategoryTreeExpansionPreferencesForTests()
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({})
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
  })

  it('opens the failed uploads list from the manage header', async () => {
    vi.mocked(listSourceImages).mockResolvedValue([])
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)
    await screen.findByText('Blood Smear')

    await userEvent.click(screen.getByRole('button', { name: 'Failed uploads' }))

    expect(await screen.findByText('No failed uploads.')).toBeInTheDocument()
    expect(listSourceImages).toHaveBeenCalledWith({ status: 'failed', limit: 200 })
  })

  it('reports failed-upload dismissals from the manage dialog to the parent', async () => {
    vi.mocked(listSourceImages).mockResolvedValue([
      {
        id: 77,
        original_filename: 'broken.tiff',
        status: 'failed',
        progress: 20,
        error_message: 'Processing failed: unsupported format',
        status_message: null,
        name: null,
        category_id: null,
        copyright: null,
        description: null,
        active: true,
        image_id: null,
        file_size: 10,
        source_checksum: null,
        tile_settings_hash: null,
        tiles_generated_at: null,
        tile_cache_status: 'missing',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ])
    const onDismissFailedUpload = vi.fn()
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        onDismissFailedUpload={onDismissFailedUpload}
      />,
    )
    await screen.findByText('Blood Smear')

    await userEvent.click(screen.getByRole('button', { name: 'Failed uploads' }))
    await userEvent.click((await screen.findAllByRole('button', { name: 'Dismiss' }))[0])

    expect(onDismissFailedUpload).toHaveBeenCalledWith(77)
  })

  it('points at Recently deleted in the delete dialog (#2089)', async () => {
    const user = userEvent.setup()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(await screen.findByRole('dialog', { name: 'Delete Image' })).toBeInTheDocument()
    expect(
      screen.getByText('This moves the image to Recently deleted. An admin can restore it.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('This action cannot be undone.')).not.toBeInTheDocument()
  })

  it('warns when deleting a homed image, naming the collections that link it (#2101)', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: null,
        home_collection_id: 30,
        location: {
          category_path: 'Microscopy',
          home_collection_id: 30,
          home_collection_name: 'Epithelium',
        },
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    // linked-elsewhere names caller-visible linking collections and counts
    // the hidden rest — keyed on the home collection (30).
    vi.mocked(fetchLinkedElsewhere).mockResolvedValue({
      images: [
        {
          image_id: 101,
          image_name: 'Blood Smear',
          collections: [
            { id: 41, name: 'Reference set' },
            { id: 42, name: 'Exam prep' },
          ],
          hidden_count: 0,
        },
      ],
    })
    const user = userEvent.setup()
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(await screen.findByRole('dialog', { name: 'Delete Image' })).toBeInTheDocument()
    expect(screen.getByText(/This image lives in.*— deleting removes it there/)).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByText(
          /also linked in Reference set, Exam prep — it disappears from all of them/,
        ),
      ).toBeInTheDocument(),
    )
    expect(fetchLinkedElsewhere).toHaveBeenCalledWith(30)
  })

  it('counts unviewable linking collections in the homed-delete warning (#2101)', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/t/101.jpg',
        tile_sources: '/tiles/101.dzi',
        category_id: null,
        home_collection_id: 30,
        location: {
          category_path: 'Microscopy',
          home_collection_id: 30,
          home_collection_name: 'Epithelium',
        },
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    vi.mocked(fetchLinkedElsewhere).mockResolvedValue({
      images: [
        {
          image_id: 101,
          image_name: 'Blood Smear',
          collections: [{ id: 41, name: 'Reference set' }],
          hidden_count: 2,
        },
      ],
    })
    const user = userEvent.setup()
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(await screen.findByRole('dialog', { name: 'Delete Image' })).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByText(/also linked in Reference set, and 2 more — it disappears from all/),
      ).toBeInTheDocument(),
    )
  })

  it('warns about wholly hidden links without naming any collection (#2101)', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/t/101.jpg',
        tile_sources: '/tiles/101.dzi',
        category_id: null,
        home_collection_id: 30,
        location: {
          category_path: 'Microscopy',
          home_collection_id: 30,
          home_collection_name: 'Epithelium',
        },
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    vi.mocked(fetchLinkedElsewhere).mockResolvedValue({
      images: [
        {
          image_id: 101,
          image_name: 'Blood Smear',
          collections: [],
          hidden_count: 1,
        },
      ],
    })
    const user = userEvent.setup()
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(await screen.findByRole('dialog', { name: 'Delete Image' })).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByText(/also linked in 1 other collection — it disappears from all/),
      ).toBeInTheDocument(),
    )
  })

  it('shows no homed-image warning for a category-filed image', async () => {
    const user = userEvent.setup()
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    expect(await screen.findByRole('dialog', { name: 'Delete Image' })).toBeInTheDocument()
    expect(screen.queryByText(/This image lives in/)).not.toBeInTheDocument()
    expect(fetchLinkedElsewhere).not.toHaveBeenCalled()
  })

  it('renders a Groups column with group chips for image category restrictions', async () => {
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    })

    expect(screen.getByRole('columnheader', { name: 'Groups' })).toBeInTheDocument()
    const groupChip = screen.getByText('Lab A2').closest('[data-testid="group-chip"]')
    expect(groupChip).toBeInTheDocument()
  })

  it('renders pagination controls at both the top and bottom of the table (#668)', async () => {
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    expect(screen.getAllByLabelText('Go to next page')).toHaveLength(2)
    expect(screen.getAllByLabelText('Go to previous page')).toHaveLength(2)
  })

  it('marks non-interactive cells of dimmed (inactive) rows with data-dimmed, leaving interactive cells unmarked (#651)', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: false,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    const nameCell = (await screen.findByText('Blood Smear')).closest('td')
    expect(nameCell).toHaveAttribute('data-dimmed')

    const actionsCell = screen.getByRole('button', { name: 'actions' }).closest('td')
    expect(actionsCell).not.toHaveAttribute('data-dimmed')
  })

  it('uses reduced opacity for inherited program and group chips', async () => {
    const inheritedCategories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        programIds: [1],
        groupIds: [7],
        children: [
          makeCategory({
            id: 10,
            label: 'Microscopy',
            parentId: 1,
          }),
        ],
      }),
    ]
    localStorage.setItem(
      'hrivpref:table-columns:manage-images:user:1',
      JSON.stringify({
        thumbnail: true,
        id: false,
        name: true,
        category: true,
        copyright: false,
        description: false,
        program: true,
        group: true,
        active: true,
        updated_at: true,
        created_at: false,
        dimensions: false,
        file_size: false,
        measurement: false,
        annotations: false,
      }),
    )

    render(<ManagePage categories={inheritedCategories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    expect(screen.getByText('Medical Lab').closest('[data-testid="program-chip"]')).toHaveStyle({
      opacity: '0.6',
    })
    expect(screen.getByText('Lab A2').closest('[data-testid="group-chip"]')).toHaveStyle({
      opacity: '0.6',
    })
  })

  it('shows the configured default visible columns', async () => {
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Category' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Groups' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Visibility' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Modified' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'ID' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Program' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Copyright' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Description' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Created' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Uploaded by' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Dimensions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'File Size' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Measurement' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Annotations' })).not.toBeInTheDocument()
  })

  it('shows the annotations column only after enabling it in the column chooser', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Annotated Slide',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: { canvas_annotations: [{ id: 'annotation-1' }] },
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Unannotated Slide',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: { canvas_annotations: [] },
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Annotated Slide')

    expect(screen.queryByRole('columnheader', { name: 'Annotations' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Annotations' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Choose image table columns' }),
      ).not.toBeInTheDocument()
    })

    await waitFor(() => {
      expect(screen.getByRole('columnheader', { name: 'Annotations' })).toBeInTheDocument()
    })

    const annotatedRow = screen.getByText('Annotated Slide').closest('tr')
    const unannotatedRow = screen.getByText('Unannotated Slide').closest('tr')
    expect(annotatedRow).not.toBeNull()
    expect(unannotatedRow).not.toBeNull()
    expect(
      within(annotatedRow as HTMLElement).getByLabelText('Has annotations'),
    ).toBeInTheDocument()
    expect(
      within(unannotatedRow as HTMLElement).queryByLabelText('Has annotations'),
    ).not.toBeInTheDocument()
  }, 30_000)

  it('shows stored objectives in the optional Objective column', async () => {
    const user = userEvent.setup()
    const base = {
      thumb: '/thumb-a.jpg',
      tile_sources: '/tile-a.dzi',
      category_id: 10,
      copyright: null,
      description: null,
      active: true,
      version: 1,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    }
    vi.mocked(fetchImages).mockResolvedValue([
      {
        ...base,
        id: 201,
        name: 'Oil film',
        sort_order: 0,
        metadata_extra: { objective_power: 100 },
      },
      { ...base, id: 202, name: 'Phone shot', sort_order: 1, metadata_extra: null },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)
    await screen.findByText('Oil film')
    expect(screen.queryByRole('columnheader', { name: 'Objective' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Objective' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await waitFor(() => {
      expect(screen.getByRole('columnheader', { name: 'Objective' })).toBeInTheDocument()
    })
    const oilRow = screen.getByText('Oil film').closest('tr') as HTMLElement
    const phoneRow = screen.getByText('Phone shot').closest('tr') as HTMLElement
    expect(within(oilRow).getByText('×100')).toBeInTheDocument()
    expect(within(phoneRow).queryByText(/^×/)).not.toBeInTheDocument()
  }, 30_000)

  it('shows, filters and sorts the optional Description column', async () => {
    const user = userEvent.setup()
    const base = {
      thumb: '/thumb.jpg',
      tile_sources: '/tile.dzi',
      category_id: 10,
      copyright: null,
      active: true,
      metadata_extra: null,
      version: 1,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    }
    vi.mocked(fetchImages).mockResolvedValue([
      { ...base, id: 301, name: 'Slide A', sort_order: 0, description: 'Zebra stripes' },
      { ...base, id: 302, name: 'Slide B', sort_order: 1, description: 'Apple cells' },
      { ...base, id: 303, name: 'Slide C', sort_order: 2, description: null },
    ])
    localStorage.setItem(
      'hrivpref:table-columns:manage-images:user:1',
      JSON.stringify({ name: true, description: true }),
    )

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)
    await screen.findByText('Slide A')

    const header = screen.getByRole('columnheader', { name: 'Description' })
    expect(
      within(screen.getByText('Slide B').closest('tr')!).getByText('Apple cells'),
    ).toBeVisible()
    expect(within(screen.getByText('Slide C').closest('tr')!).getByText('—')).toBeInTheDocument()

    await user.click(within(header).getByRole('button', { name: 'Description' }))
    const names = () => screen.getAllByText(/^Slide [ABC]$/).map((cell) => cell.textContent)
    expect(names()).toEqual(['Slide C', 'Slide B', 'Slide A'])

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Description' }))
    await user.type(screen.getByPlaceholderText('Filter by description'), 'zebra')

    await waitFor(() => {
      expect(screen.queryByText('Slide B')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Slide A')).toBeInTheDocument()
    expect(within(filterBar).getByText('Description: zebra')).toBeInTheDocument()
  })

  it('shows, filters and sorts the optional Instructor note column', async () => {
    const user = userEvent.setup()
    const base = {
      thumb: '/thumb.jpg',
      tile_sources: '/tile.dzi',
      category_id: 10,
      copyright: null,
      description: null,
      active: true,
      metadata_extra: null,
      version: 1,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    }
    vi.mocked(fetchImages).mockResolvedValue([
      { ...base, id: 401, name: 'Slide A', sort_order: 0, instructor_note: 'Zebra stain' },
      { ...base, id: 402, name: 'Slide B', sort_order: 1, instructor_note: 'Apple quiz' },
      { ...base, id: 403, name: 'Slide C', sort_order: 2, instructor_note: null },
    ])
    localStorage.setItem(
      'hrivpref:table-columns:manage-images:user:1',
      JSON.stringify({ name: true, instructor_note: true }),
    )

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)
    await screen.findByText('Slide A')

    const header = screen.getByRole('columnheader', { name: 'Instructor note' })
    expect(within(screen.getByText('Slide B').closest('tr')!).getByText('Apple quiz')).toBeVisible()
    expect(within(screen.getByText('Slide C').closest('tr')!).getByText('—')).toBeInTheDocument()

    await user.click(within(header).getByRole('button', { name: 'Instructor note' }))
    const names = () => screen.getAllByText(/^Slide [ABC]$/).map((cell) => cell.textContent)
    expect(names()).toEqual(['Slide C', 'Slide B', 'Slide A'])

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Instructor note' }))
    await user.type(screen.getByPlaceholderText('Filter by instructor note'), 'zebra')

    await waitFor(() => {
      expect(screen.queryByText('Slide B')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Slide A')).toBeInTheDocument()
    expect(within(filterBar).getByText('Instructor note: zebra')).toBeInTheDocument()
  })

  it('keeps the filter bar in sync with visible columns', async () => {
    const user = userEvent.setup()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).getByRole('button', { name: 'Group' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Groups' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Choose image table columns' }),
      ).not.toBeInTheDocument()
    })

    expect(screen.queryByRole('columnheader', { name: 'Groups' })).not.toBeInTheDocument()
    expect(within(filterBar).queryByRole('button', { name: 'Group' })).not.toBeInTheDocument()
  }, 30_000)

  function makeManageImage(id: number, name: string): ApiImage {
    return {
      id,
      name,
      thumb: '/thumb.jpg',
      tile_sources: '/tile.dzi',
      category_id: 10,
      copyright: null,
      description: null,
      active: true,
      sort_order: 0,
      metadata_extra: null,
      version: 1,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
    }
  }

  it('shows uploader names in the opt-in Uploaded by column and sorts by them (#1657)', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      { ...makeManageImage(101, 'Blood Smear'), uploaded_by_name: 'Zoe Park' },
      { ...makeManageImage(102, 'Gram Stain'), uploaded_by_name: 'Amir Khan' },
      { ...makeManageImage(103, 'Seed Slide'), uploaded_by_name: null },
    ])
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')
    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Uploaded by' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    const header = await screen.findByRole('columnheader', { name: 'Uploaded by' })
    const seedRow = screen.getByText('Seed Slide').closest('tr')!
    expect(within(seedRow).getByText('—')).toBeInTheDocument()

    await user.click(within(header).getByRole('button', { name: 'Uploaded by' }))
    const order = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) =>
          ['Blood Smear', 'Gram Stain', 'Seed Slide'].find((n) => row.textContent?.includes(n)),
        )
    // Ascending: no uploader first, then by name.
    expect(order()).toEqual(['Seed Slide', 'Gram Stain', 'Blood Smear'])
  }, 30_000)

  it('does not offer the Collections column while the feature flag is off', async () => {
    const user = userEvent.setup()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Choose image table columns',
    })
    expect(within(dialog).queryByRole('checkbox', { name: 'Collections' })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    expect(screen.queryByRole('columnheader', { name: 'Collections' })).not.toBeInTheDocument()
    expect(fetchImageCollectionsMap).not.toHaveBeenCalled()
  })

  it('lists collection memberships in an opt-in column with a matching filter', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      makeManageImage(101, 'Blood Smear'),
      makeManageImage(102, 'Gram Stain'),
    ])
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({
      101: [{ id: 5, name: 'Case Studies' }],
    })
    render(
      <ManagePage categories={categories} programs={programs} groups={groups} collectionsEnabled />,
    )

    await screen.findByText('Blood Smear')

    // Opt-in and lazily fetched: no column, no membership call yet.
    expect(screen.queryByRole('columnheader', { name: 'Collections' })).not.toBeInTheDocument()
    expect(fetchImageCollectionsMap).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Choose image table columns',
    })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Collections' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await waitFor(() => expect(fetchImageCollectionsMap).toHaveBeenCalled())
    expect(await screen.findByRole('columnheader', { name: 'Collections' })).toBeInTheDocument()

    const memberRow = screen.getByText('Blood Smear').closest('tr')!
    expect(within(memberRow).getByRole('link', { name: 'Case Studies' })).toHaveAttribute(
      'href',
      '/?collection=5',
    )
    const otherRow = screen.getByText('Gram Stain').closest('tr')!
    expect(within(otherRow).queryByRole('link', { name: 'Case Studies' })).not.toBeInTheDocument()

    // The Collection facet appears only while the column is visible.
    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Collection' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Case Studies' }))

    expect(await screen.findByText('Collection: Case Studies')).toBeInTheDocument()
    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.queryByText('Gram Stain')).not.toBeInTheDocument()
  }, 30_000)

  it('drops the Collection facet and its selection when the column is hidden', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      makeManageImage(101, 'Blood Smear'),
      makeManageImage(102, 'Gram Stain'),
    ])
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({
      101: [{ id: 5, name: 'Case Studies' }],
    })
    render(
      <ManagePage categories={categories} programs={programs} groups={groups} collectionsEnabled />,
    )

    await screen.findByText('Blood Smear')
    const filterBar = screen.getByRole('region', { name: 'Filter by' })

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    let dialog = await screen.findByRole('dialog', {
      name: 'Choose image table columns',
    })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Collections' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    await user.click(await within(filterBar).findByRole('button', { name: 'Collection' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Case Studies' }))
    expect(await screen.findByText('Collection: Case Studies')).toBeInTheDocument()
    expect(screen.queryByText('Gram Stain')).not.toBeInTheDocument()

    // Hiding the column clears the selection along with the facet button.
    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Collections' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    expect(screen.queryByRole('columnheader', { name: 'Collections' })).not.toBeInTheDocument()
    expect(within(filterBar).queryByRole('button', { name: 'Collection' })).not.toBeInTheDocument()
    expect(screen.queryByText('Collection: Case Studies')).not.toBeInTheDocument()
    await screen.findByText('Gram Stain')
  }, 30_000)

  it('ignores a stored Collection selection while the feature flag is off', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      makeManageImage(101, 'Blood Smear'),
      makeManageImage(102, 'Gram Stain'),
    ])
    localStorage.setItem(
      'hrivpref:table-filters:manage-images:user:1',
      JSON.stringify({ collections: [5] }),
    )
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    // The stale selection must not filter rows against a membership map
    // that never loads — and no Collection facet surfaces to explain it.
    await screen.findByText('Blood Smear')
    expect(screen.getByText('Gram Stain')).toBeInTheDocument()
    expect(fetchImageCollectionsMap).not.toHaveBeenCalled()
    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).queryByRole('button', { name: 'Collection' })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Collection:/)).not.toBeInTheDocument()
  })

  it('renders headers and row cells in the persisted column order', async () => {
    localStorage.setItem(
      'hrivpref:table-column-order:manage-images:user:1',
      JSON.stringify([
        'thumbnail',
        'updated_at',
        'name',
        'category',
        'group',
        'active',
        'id',
        'copyright',
        'description',
        'program',
        'created_at',
        'dimensions',
        'file_size',
        'measurement',
        'objective',
        'annotations',
      ]),
    )
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    const headerNames = screen.getAllByRole('columnheader').map((cell) => cell.textContent ?? '')
    expect(headerNames.indexOf('Modified')).toBeLessThan(headerNames.indexOf('Name'))

    // Cells stay aligned under their headers — the fixed checkbox/actions
    // columns occupy the same slots in both arrays.
    const row = screen.getByText('Blood Smear').closest('tr')!
    const cellTexts = within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent ?? '')
    expect(cellTexts.indexOf('Blood Smear')).toBe(headerNames.indexOf('Name'))
  })

  it('shows the filtered result total beside the active chips only when a filter is applied', async () => {
    const user = userEvent.setup()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    expect(screen.queryByText('1 of 1 image')).not.toBeInTheDocument()

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Group' }))
    expect(screen.queryByPlaceholderText('Select groups')).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Lab A2' }))

    await waitFor(() => {
      expect(screen.getByText('1 of 1 image')).toBeInTheDocument()
    })
  })

  it('shows an in-table no-match message when filters exclude all images', async () => {
    const user = userEvent.setup()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Name' }))
    await user.type(screen.getByPlaceholderText('Filter by name'), 'No Match')

    await waitFor(() => {
      expect(screen.getByText('No images match the selected filters.')).toBeInTheDocument()
      expect(screen.getByText('0 of 1 image')).toBeInTheDocument()
    })
  })

  it('treats comma-only persisted text filters as inactive chrome', async () => {
    localStorage.setItem(
      'hrivpref:table-filters:manage-images:user:1',
      JSON.stringify({
        text: { name: ' , ,' },
        programs: [],
        groups: [],
        visibility: [],
      }),
    )

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument()
    expect(screen.queryByText('1 of 1 image')).not.toBeInTheDocument()
  })

  it('prunes stale persisted program selections after hydrating filters', async () => {
    localStorage.setItem(
      'hrivpref:table-filters:manage-images:user:1',
      JSON.stringify({
        text: {},
        programs: [999],
        groups: [],
        visibility: [],
      }),
    )

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    })

    expect(screen.queryByText('No images match the selected filters.')).not.toBeInTheDocument()
  })

  it('prunes stale persisted category selections after hydrating filters', async () => {
    localStorage.setItem(
      'hrivpref:table-filters:manage-images:user:1',
      JSON.stringify({
        text: {},
        programs: [],
        groups: [],
        visibility: [],
        categories: [999],
      }),
    )

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    })

    expect(screen.queryByText('Category:')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(
        JSON.parse(localStorage.getItem('hrivpref:table-filters:manage-images:user:1') ?? '{}'),
      ).toMatchObject({ categories: [] })
    })
  })

  it('preserves non-program persisted filters when navigation selects a program', async () => {
    const twoPrograms: Program[] = [
      ...programs,
      { id: 2, name: 'Other Program', oidc_group: null, created_at: '', updated_at: '' },
    ]
    const twoCategories = [
      makeCategory({ id: 10, label: 'Microscopy A', programIds: [1], groupIds: [7] }),
      makeCategory({ id: 11, label: 'Microscopy B', programIds: [2], groupIds: [7] }),
    ]
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Persisted Filter Target',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Navigation Target',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 11,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    localStorage.setItem(
      'hrivpref:table-filters:manage-images:user:1',
      JSON.stringify({
        text: { name: 'Persisted' },
        programs: [1],
        groups: [],
        visibility: [],
      }),
    )

    render(
      <ManagePage
        categories={twoCategories}
        programs={twoPrograms}
        groups={groups}
        initialProgramFilter="Other Program"
      />,
    )

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Filter by' })).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameButton = within(filterBar).getByRole('button', { name: 'Name' })
    const programButton = within(filterBar).getByRole('button', { name: 'Program' })

    expect(programButton).toHaveTextContent('1')
    expect(nameButton).toHaveTextContent('1')
    expect(screen.queryByText('Navigation Target')).not.toBeInTheDocument()
    expect(screen.getByText('No images match the selected filters.')).toBeInTheDocument()
  })

  it('filters images by category subtree and restores selected categories from localStorage', async () => {
    const user = userEvent.setup()
    const categoryTree = [
      makeCategory({
        id: 1,
        label: 'Architecture',
        children: [
          makeCategory({ id: 4, label: 'American', parentId: 1 }),
          makeCategory({
            id: 3,
            label: 'Italian',
            parentId: 1,
            children: [makeCategory({ id: 5, label: 'Gothic', parentId: 3 })],
          }),
        ],
      }),
      makeCategory({ id: 2, label: 'Panoramas' }),
    ]
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Duomo',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 3,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Duomo Gothic Detail',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 5,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 103,
        name: 'Highsmith',
        thumb: '/thumb-c.jpg',
        tile_sources: '/tile-c.dzi',
        category_id: 4,
        copyright: null,
        description: null,
        active: true,
        sort_order: 2,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 104,
        name: 'Library of Congress',
        thumb: '/thumb-d.jpg',
        tile_sources: '/tile-d.dzi',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        sort_order: 3,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    const { unmount } = render(
      <ManagePage categories={categoryTree} programs={programs} groups={groups} />,
    )

    await screen.findByText('Duomo')
    await screen.findByText('Duomo Gothic Detail')
    await screen.findByText('Highsmith')
    await screen.findByText('Library of Congress')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(filterBar.querySelector('button[aria-label="Category"]') as HTMLElement)
    const architectureRow = screen.getAllByRole('menuitemcheckbox', { name: /Architecture/ })[0]
    await user.click(within(architectureRow).getByRole('checkbox'))

    await waitFor(() => {
      expect(screen.getByText('Category: Architecture')).toBeInTheDocument()
      expect(screen.getByText('Duomo')).toBeInTheDocument()
      expect(screen.getByText('Duomo Gothic Detail')).toBeInTheDocument()
      expect(screen.getByText('Highsmith')).toBeInTheDocument()
      expect(screen.queryByText('Library of Congress')).not.toBeInTheDocument()
      expect(
        JSON.parse(localStorage.getItem('hrivpref:table-filters:manage-images:user:1') ?? '{}'),
      ).toMatchObject({ categories: [1] })
    })

    unmount()
    render(<ManagePage categories={categoryTree} programs={programs} groups={groups} />)

    await screen.findByText('Duomo')
    expect(screen.getByText('Category: Architecture')).toBeInTheDocument()
    expect(screen.queryByText('Library of Congress')).not.toBeInTheDocument()
  })

  it('deletes one category chip without clearing sibling category selections', async () => {
    const user = userEvent.setup()
    const categoryTree = [
      makeCategory({
        id: 1,
        label: 'Architecture',
        children: [
          makeCategory({ id: 4, label: 'American', parentId: 1 }),
          makeCategory({
            id: 3,
            label: 'Italian',
            parentId: 1,
            children: [makeCategory({ id: 5, label: 'Gothic', parentId: 3 })],
          }),
        ],
      }),
      makeCategory({ id: 2, label: 'Panoramas' }),
    ]
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Duomo',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 3,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Duomo Gothic Detail',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 5,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 103,
        name: 'Highsmith',
        thumb: '/thumb-c.jpg',
        tile_sources: '/tile-c.dzi',
        category_id: 4,
        copyright: null,
        description: null,
        active: true,
        sort_order: 2,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 104,
        name: 'Library of Congress',
        thumb: '/thumb-d.jpg',
        tile_sources: '/tile-d.dzi',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        sort_order: 3,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categoryTree} programs={programs} groups={groups} />)

    await screen.findByText('Duomo')
    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(filterBar.querySelector('button[aria-label="Category"]') as HTMLElement)

    const architectureRow = screen.getAllByRole('menuitemcheckbox', { name: /Architecture/ })[0]
    const panoramasRow = screen.getAllByRole('menuitemcheckbox', { name: /Panoramas/ })[0]
    await user.click(within(architectureRow).getByRole('checkbox'))
    await user.click(within(panoramasRow).getByRole('checkbox'))

    await waitFor(() => {
      expect(screen.getByText('Category: Architecture')).toBeInTheDocument()
      expect(screen.getByText('Category: Panoramas')).toBeInTheDocument()
      expect(screen.getByText('4 of 4 images')).toBeInTheDocument()
    })

    const architectureChip = screen
      .getByText('Category: Architecture')
      .closest('[data-testid="filter-chip"]')
    expect(architectureChip).not.toBeNull()
    fireEvent.click(within(architectureChip as HTMLElement).getByTestId('CancelIcon'))

    await waitFor(() => {
      expect(screen.queryByText('Category: Architecture')).not.toBeInTheDocument()
      expect(screen.getByText('Category: Panoramas')).toBeInTheDocument()
      expect(screen.queryByText('Duomo')).not.toBeInTheDocument()
      expect(screen.queryByText('Duomo Gothic Detail')).not.toBeInTheDocument()
      expect(screen.queryByText('Highsmith')).not.toBeInTheDocument()
      expect(screen.getByText('Library of Congress')).toBeInTheDocument()
      expect(screen.getByText('1 of 4 images')).toBeInTheDocument()
      expect(
        JSON.parse(localStorage.getItem('hrivpref:table-filters:manage-images:user:1') ?? '{}'),
      ).toMatchObject({ categories: [2] })
    })
  })

  it('matches comma-separated name filters with AND semantics', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Urine Slide',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')
    await screen.findByText('Urine Slide')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Filter by name'), 'Blood, Smear')
    await user.click(nameFilterButton)

    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.queryByText('Urine Slide')).not.toBeInTheDocument()
    expect(within(filterBar).getByRole('button', { name: 'Name' })).toHaveTextContent('2')
    expect(within(filterBar).getByText('Name: Blood')).toBeInTheDocument()
    expect(within(filterBar).getByText('Name: Smear')).toBeInTheDocument()
    expect(within(filterBar).queryByText('Name: Blood, Smear')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 images')).toBeInTheDocument()

    const bloodChip = within(filterBar)
      .getByText('Name: Blood')
      .closest('[data-testid="filter-chip"]')
    expect(bloodChip).not.toBeNull()
    fireEvent.click(within(bloodChip as HTMLElement).getByTestId('CancelIcon'))

    expect(within(filterBar).queryByText('Name: Blood')).not.toBeInTheDocument()
    expect(within(filterBar).getByText('Name: Smear')).toBeInTheDocument()
    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.getByText('1 of 2 images')).toBeInTheDocument()
  })

  it('removes same-column text chips through the latest filter state', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Urine Slide',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')
    await screen.findByText('Urine Slide')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Filter by name'), 'Blood, Smear')
    await user.click(nameFilterButton)

    expect(within(filterBar).getByText('Name: Blood')).toBeInTheDocument()
    expect(within(filterBar).getByText('Name: Smear')).toBeInTheDocument()

    const deleteIcons = within(filterBar).getAllByTestId('CancelIcon')
    fireEvent.click(deleteIcons[0])
    fireEvent.click(deleteIcons[1])

    await waitFor(() => {
      expect(within(filterBar).queryByText('Name: Blood')).not.toBeInTheDocument()
      expect(within(filterBar).queryByText('Name: Smear')).not.toBeInTheDocument()
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
      expect(screen.getByText('Urine Slide')).toBeInTheDocument()
    })
  })

  it('keeps duplicate program names as distinct filter options keyed by id', async () => {
    const duplicatePrograms: Program[] = [
      { id: 1, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
    ]
    const duplicateCategories = [
      makeCategory({ id: 10, label: 'Microscopy A', programIds: [1], groupIds: [7] }),
      makeCategory({ id: 11, label: 'Microscopy B', programIds: [2], groupIds: [7] }),
    ]
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Urine Slide',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 11,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    localStorage.setItem(
      'hrivpref:table-columns:manage-images:user:1',
      JSON.stringify({
        thumbnail: true,
        id: false,
        name: true,
        category: true,
        copyright: false,
        description: false,
        program: true,
        group: true,
        active: true,
        updated_at: true,
        created_at: false,
        dimensions: false,
        file_size: false,
        measurement: false,
        annotations: false,
      }),
    )

    const user = userEvent.setup()
    render(
      <ManagePage categories={duplicateCategories} programs={duplicatePrograms} groups={groups} />,
    )

    await screen.findByText('Blood Smear')
    await screen.findByText('Urine Slide')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Program' }))

    const options = await screen.findAllByRole('menuitemcheckbox', { name: 'Medical Lab' })
    expect(options).toHaveLength(2)

    await user.click(options[0])

    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
      expect(screen.queryByText('Urine Slide')).not.toBeInTheDocument()
      expect(screen.getByText('1 of 2 images')).toBeInTheDocument()
    })
  })

  it('adds program chip-click filters instead of replacing the existing selection', async () => {
    const additivePrograms: Program[] = [
      { id: 1, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' },
    ]
    const additiveCategories = [
      makeCategory({ id: 10, label: 'Microscopy', programIds: [1, 2], groupIds: [7] }),
      makeCategory({ id: 11, label: 'Histology', programIds: [2], groupIds: [7] }),
    ]
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb-a.jpg',
        tile_sources: '/tile-a.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
      {
        id: 102,
        name: 'Tissue Section',
        thumb: '/thumb-b.jpg',
        tile_sources: '/tile-b.dzi',
        category_id: 11,
        copyright: null,
        description: null,
        active: true,
        sort_order: 1,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    localStorage.setItem(
      'hrivpref:table-columns:manage-images:user:1',
      JSON.stringify({
        thumbnail: true,
        id: false,
        name: true,
        category: true,
        copyright: false,
        description: false,
        program: true,
        group: true,
        active: true,
        updated_at: true,
        created_at: false,
        dimensions: false,
        file_size: false,
        measurement: false,
        annotations: false,
      }),
    )

    const user = userEvent.setup()
    render(
      <ManagePage categories={additiveCategories} programs={additivePrograms} groups={groups} />,
    )

    await screen.findByText('Blood Smear')
    await screen.findByText('Tissue Section')

    await user.click(screen.getByText('Medical Lab'))
    await waitFor(() => {
      expect(screen.getByText('Program: Medical Lab')).toBeInTheDocument()
      expect(screen.getByText('1 of 2 images')).toBeInTheDocument()
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
      expect(screen.queryByText('Tissue Section')).not.toBeInTheDocument()
    })

    const bloodSmearRow = screen.getByText('Blood Smear').closest('tr')
    expect(bloodSmearRow).not.toBeNull()
    await user.click(within(bloodSmearRow as HTMLElement).getByText('Nursing'))
    await waitFor(() => {
      expect(screen.getByText('Program: Medical Lab')).toBeInTheDocument()
      expect(screen.getByText('Program: Nursing')).toBeInTheDocument()
      expect(screen.getByText('2 of 2 images')).toBeInTheDocument()
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
      expect(screen.getByText('Tissue Section')).toBeInTheDocument()
    })
  })

  it('greyscales the thumbnail when an image is inactive', async () => {
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: false,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])

    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    const thumbnail = await screen.findByAltText('Blood Smear')
    expect(thumbnail).toHaveStyle({ filter: 'grayscale(1)' })
  })

  it('toggles visibility without refetching the image list', async () => {
    vi.mocked(updateImage).mockResolvedValue({
      id: 101,
      name: 'Blood Smear',
      thumb: '/thumb.jpg',
      tile_sources: '/tile.dzi',
      category_id: 10,
      copyright: null,
      description: null,
      active: false,
      sort_order: 0,
      metadata_extra: null,
      version: 2,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-03T00:00:00Z',
    })

    const { container } = render(
      <ManagePage categories={categories} programs={programs} groups={groups} />,
    )

    await screen.findByText('Blood Smear')
    const checkboxes = Array.from(container.querySelectorAll('input[type="checkbox"]'))
    const toggle = checkboxes.find((input) => input.checked)
    expect(toggle).toBeDefined()
    fireEvent.click(toggle!)

    await waitFor(() => {
      expect(updateImage).toHaveBeenCalledWith(101, { active: false }, 1)
    })
    expect(fetchImages).toHaveBeenCalledTimes(1)
  })

  it('surfaces image edit failures without reporting a category change', async () => {
    const user = userEvent.setup()
    const onError = vi.fn()
    const onCategoriesChanged = vi.fn()
    vi.mocked(fetchImages).mockResolvedValue([
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: 10,
        copyright: null,
        description: 'Existing note',
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    vi.mocked(updateImage).mockRejectedValue(new Error('Server error'))

    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        onError={onError}
        onCategoriesChanged={onCategoriesChanged}
      />,
    )

    await user.click(await screen.findByText('Blood Smear'))
    await user.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith('Failed to update image.')
    })
    expect(onCategoriesChanged).not.toHaveBeenCalled()
  })

  it('keeps the image table mounted during a background refresh after initial load', async () => {
    const firstFetch = createDeferred<ApiImage[]>()
    const secondFetch = createDeferred<ApiImage[]>()
    const images: ApiImage[] = [
      {
        id: 101,
        name: 'Blood Smear',
        thumb: '/thumb.jpg',
        tile_sources: '/tile.dzi',
        category_id: 10,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: null,
        height: null,
        file_size: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ]
    vi.mocked(fetchImages)
      .mockImplementationOnce(() => firstFetch.promise)
      .mockImplementationOnce(() => secondFetch.promise)

    const { rerender } = render(
      <ManagePage categories={categories} programs={programs} groups={groups} />,
    )

    expect(screen.getByRole('progressbar')).toBeInTheDocument()

    await act(async () => {
      firstFetch.resolve(images)
    })

    await screen.findByText('Blood Smear')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    rerender(
      <ManagePage categories={categories} programs={programs} groups={groups} imagesVersion={1} />,
    )

    await waitFor(() => {
      expect(fetchImages).toHaveBeenCalledTimes(2)
    })

    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    await act(async () => {
      secondFetch.resolve(images)
    })
    await waitFor(() => {
      expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    })
  })

  it('persists selected columns between renders', async () => {
    const storageKey = 'hrivpref:table-columns:manage-images:user:1'
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        thumbnail: true,
        id: false,
        name: true,
        category: true,
        copyright: false,
        description: false,
        program: true,
        group: true,
        active: true,
        updated_at: true,
        created_at: false,
        dimensions: false,
        file_size: false,
        measurement: false,
      }),
    )

    const { unmount } = render(
      <ManagePage categories={categories} programs={programs} groups={groups} />,
    )

    await screen.findByText('Blood Smear')
    expect(JSON.parse(localStorage.getItem(storageKey) ?? '{}')).toMatchObject({
      program: true,
    })

    expect(screen.getByRole('columnheader', { name: 'Program' })).toBeInTheDocument()

    unmount()
    render(<ManagePage categories={categories} programs={programs} groups={groups} />)

    await screen.findByText('Blood Smear')
    expect(screen.getByRole('columnheader', { name: 'Program' })).toBeInTheDocument()
  })

  it('shows hidden-by-category tooltips for inherited hidden row indicators', async () => {
    const inheritedHiddenCategories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        status: 'hidden',
        children: [
          makeCategory({
            id: 10,
            label: 'Microscopy',
            parentId: 1,
            programIds: [1],
            groupIds: [7],
          }),
        ],
      }),
    ]

    render(
      <ManagePage categories={inheritedHiddenCategories} programs={programs} groups={groups} />,
    )

    await screen.findByText('Blood Smear')

    const breadcrumbIcon = screen.getByLabelText('Category hidden from students by ancestor')
    fireEvent.mouseOver(breadcrumbIcon)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Hidden by category')

    const visibilitySwitch = screen.getByRole('switch')
    expect(visibilitySwitch).toBeDisabled()
    fireEvent.mouseOver(visibilitySwitch.closest('span') as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Hidden by category')
  })
})

describe('ManagePage — collection home destinations (epic #2091/#2098)', () => {
  const homeCollection = makeCollectionSummary({
    id: 12,
    name: 'Epithelium atlas',
    type: 'sequence',
    visibility: 'public',
    homedCount: 1,
    owners: [{ kind: 'user', userId: 1, name: 'Casey Curator', role: 'instructor' }],
  })
  const categoriesWithHome = [
    makeCategory({
      id: 10,
      label: 'Microscopy',
      programIds: [1],
      groupIds: [7],
      collections: [homeCollection],
    }),
  ]

  it('moves an image into a collection home', async () => {
    const user = userEvent.setup()
    vi.mocked(updateImage).mockResolvedValue({} as ApiImage)
    render(
      <ManagePage
        categories={categoriesWithHome}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Move' }))

    const dialog = await screen.findByRole('dialog', { name: 'Move Image' })
    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /Epithelium atlas/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(updateImage).toHaveBeenCalledWith(101, { home_collection_id: 12 })
    })
  })

  it('moves an image to the Browse root with explicit nulls', async () => {
    const user = userEvent.setup()
    vi.mocked(updateImage).mockResolvedValue({} as ApiImage)
    render(
      <ManagePage
        categories={categoriesWithHome}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Move' }))

    const dialog = await screen.findByRole('dialog', { name: 'Move Image' })
    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /None \(top-level\) category/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(updateImage).toHaveBeenCalledWith(101, {
        category_id: null,
        home_collection_id: null,
      })
    })
  })

  it('bulk-moves selected images into a collection home', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateImages).mockResolvedValue([])
    render(
      <ManagePage
        categories={categoriesWithHome}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    const row = (await screen.findByText('Blood Smear')).closest('tr') as HTMLElement
    await user.click(within(row).getByRole('checkbox'))

    await user.click(screen.getByRole('button', { name: /Bulk Edit \(1 selected\)/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Edit Images' })
    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /Epithelium atlas/ }))
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }))

    await waitFor(() => {
      expect(bulkUpdateImages).toHaveBeenCalledWith({
        image_ids: [101],
        home_collection_id: 12,
      })
    })
  })

  it('bulk root move sends explicit nulls so homed images unhome', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateImages).mockResolvedValue([])
    render(
      <ManagePage
        categories={categoriesWithHome}
        programs={programs}
        groups={groups}
        collectionHomesEnabled
      />,
    )
    const row = (await screen.findByText('Blood Smear')).closest('tr') as HTMLElement
    await user.click(within(row).getByRole('checkbox'))

    await user.click(screen.getByRole('button', { name: /Bulk Edit \(1 selected\)/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Edit Images' })
    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /None \(top-level\) category/ }))
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }))

    await waitFor(() => {
      expect(bulkUpdateImages).toHaveBeenCalledWith({
        image_ids: [101],
        category_id: null,
        home_collection_id: null,
      })
    })
  })
})

describe('ManagePage — Location and Linked Collections columns (#2101)', () => {
  function imageFor(
    id: number,
    name: string,
    location: ApiImage['location'],
    extra: Partial<ApiImage> = {},
  ): ApiImage {
    return {
      id,
      name,
      thumb: '/thumb.jpg',
      tile_sources: '/tile.dzi',
      category_id: null,
      copyright: null,
      description: null,
      active: true,
      sort_order: 0,
      metadata_extra: null,
      version: 1,
      width: null,
      height: null,
      file_size: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
      ...extra,
      location,
    }
  }

  const categoryImage = imageFor(
    101,
    'Blood Smear',
    {
      category_path: 'Microscopy',
      home_collection_id: null,
      home_collection_name: null,
    },
    { category_id: 10 },
  )
  const homedImage = imageFor(
    102,
    'Epithelium scan',
    {
      category_path: 'Microscopy',
      home_collection_id: 12,
      home_collection_name: 'Epithelium atlas',
    },
    { home_collection_id: 12 },
  )
  const rootImage = imageFor(103, 'Loose slide', {
    category_path: null,
    home_collection_id: null,
    home_collection_name: null,
  })

  const renderHomes = (
    images: ApiImage[] = [categoryImage, homedImage, rootImage],
    onOpenCollection?: (id: number) => void,
  ) => {
    vi.mocked(fetchImages).mockResolvedValue(images)
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({
      102: [
        { id: 12, name: 'Epithelium atlas' },
        { id: 5, name: 'Case Studies' },
        { id: 15, name: 'Lab practical' },
      ],
    })
    return render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionsEnabled
        collectionHomesEnabled
        onOpenCollection={onOpenCollection}
      />,
    )
  }

  it('offers Location and Linked Collections in the column chooser', async () => {
    const user = userEvent.setup()
    renderHomes()
    await screen.findByText('Blood Smear')

    expect(screen.getByRole('columnheader', { name: 'Location' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Category' })).not.toBeInTheDocument()
    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).getByRole('button', { name: 'Location' })).toBeInTheDocument()
    expect(within(filterBar).queryByRole('button', { name: 'Category' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    expect(within(dialog).getByRole('checkbox', { name: 'Location' })).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: 'Linked Collections' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: 'Category' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: 'Collections' })).not.toBeInTheDocument()
  })

  it('renders filing path › home for homed rows and the breadcrumb for the rest', async () => {
    const open = vi.fn()
    renderHomes(undefined, open)
    await screen.findByText('Blood Smear')

    const homedRow = screen.getByText('Epithelium scan').closest('tr') as HTMLElement
    expect(homedRow).toHaveTextContent('Microscopy › Epithelium atlas')
    const homeLink = within(homedRow).getByRole('link', { name: 'Epithelium atlas' })
    expect(homeLink).toHaveAttribute('href', '/?collection=12')
    expect(within(homeLink).getByTestId('CollectionsIcon')).toBeInTheDocument()
    await userEvent.click(homeLink)
    expect(open).toHaveBeenCalledExactlyOnceWith(12)
    expect(screen.queryByRole('dialog')).toBeNull()
    // Category-homed rows keep the navigable breadcrumb.
    const categoryRow = screen.getByText('Blood Smear').closest('tr') as HTMLElement
    expect(within(categoryRow).getByRole('link', { name: 'Microscopy' })).toHaveAttribute(
      'href',
      '/?cat=10',
    )
    // Browse-root rows show no location.
    const rootRow = screen.getByText('Loose slide').closest('tr') as HTMLElement
    expect(rootRow).not.toHaveTextContent('Microscopy')
  })

  it('opens each filing category by ID without opening the collection or editing the row', async () => {
    const user = userEvent.setup()
    const onNavigateCategory = vi.fn()
    const onOpenCollection = vi.fn()
    const child = makeCategory({
      id: 11,
      parentId: 10,
      label: 'Slides',
      collections: [makeCollectionSummary({ id: 12, categoryId: 11, name: 'Epithelium atlas' })],
    })
    const parent = { ...categories[0], children: [child] }
    vi.mocked(fetchImages).mockResolvedValue([
      {
        ...homedImage,
        location: { ...homedImage.location!, category_path: 'Microscopy › Slides' },
      },
    ])
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({})
    render(
      <ManagePage
        categories={[makeCategory({ id: 4, label: 'Slides' }), parent]}
        programs={programs}
        groups={groups}
        collectionsEnabled
        collectionHomesEnabled
        onNavigateCategory={onNavigateCategory}
        onOpenCollection={onOpenCollection}
      />,
    )
    const row = within((await screen.findByText('Epithelium scan')).closest('tr')!)
    const ancestor = row.getByRole('link', { name: 'Microscopy' })
    const leaf = row.getByRole('link', { name: 'Slides' })
    expect(ancestor).toHaveAttribute('href', '/?cat=10')
    expect(leaf).toHaveAttribute('href', '/?cat=10,11')
    await user.click(ancestor)
    await user.click(leaf)
    expect(onNavigateCategory.mock.calls).toEqual([[[parent]], [[parent, child]]])
    expect(onOpenCollection).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('links each non-home membership without filtering or opening the image row', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    renderHomes(undefined, open)
    await screen.findByText('Blood Smear')

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Linked Collections' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    const header = await screen.findByRole('columnheader', { name: 'Linked Collections' })
    expect(within(header).getByRole('button')).toHaveAccessibleDescription(
      /Location shows where the original lives/,
    )
    const homedRow = screen.getByText('Epithelium scan').closest('tr') as HTMLElement
    const first = await within(homedRow).findByRole('link', { name: 'Case Studies' })
    const second = within(homedRow).getByRole('link', { name: 'Lab practical' })
    expect(first).toHaveAttribute('href', '/?collection=5')
    expect(second).toHaveAttribute('href', '/?collection=15')
    expect(within(first.closest('td')!).queryByText('Epithelium atlas')).not.toBeInTheDocument()
    expect(within(homedRow).getAllByRole('link', { name: 'Epithelium atlas' })).toHaveLength(1)
    await user.click(second)
    expect(open).toHaveBeenCalledExactlyOnceWith(15)
    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Linked Collection: Lab practical')).not.toBeInTheDocument()
  }, 30_000)

  it('filters by collection home through the Location facet, with a removable chip', async () => {
    const user = userEvent.setup()
    renderHomes()
    await screen.findByText('Blood Smear')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Location' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Epithelium atlas' }))
    // Close the popover so its copy of the label cannot satisfy later queries.
    await user.keyboard('{Escape}')

    expect(await screen.findByText('Collection home: Epithelium atlas')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('Blood Smear')).not.toBeInTheDocument()
      expect(screen.queryByText('Loose slide')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Epithelium scan')).toBeInTheDocument()

    await user.click(
      within(
        screen.getByText('Collection home: Epithelium atlas').closest('.MuiChip-root')!,
      ).getByTestId('CancelIcon'),
    )
    await screen.findByText('Blood Smear')
    expect(screen.getByText('Loose slide')).toBeInTheDocument()
  }, 30_000)

  it('matches homed rows via the home filing path when a category is selected', async () => {
    const user = userEvent.setup()
    renderHomes()
    await screen.findByText('Blood Smear')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Location' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /Microscopy/ }))
    await user.keyboard('{Escape}')

    // Both the category-homed row and the row whose home files under
    // Microscopy match; the Browse-root row does not.
    await waitFor(() => expect(screen.queryByText('Loose slide')).not.toBeInTheDocument())
    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
    expect(screen.getByText('Epithelium scan')).toBeInTheDocument()
  }, 30_000)

  it('keeps Category/Collections unchanged when the homes flag is off', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchImages).mockResolvedValue([categoryImage])
    render(
      <ManagePage categories={categories} programs={programs} groups={groups} collectionsEnabled />,
    )
    await screen.findByText('Blood Smear')

    expect(screen.getByRole('columnheader', { name: 'Category' })).toBeInTheDocument()
    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Category' }))
    // No collections facet inside the Category filter — the tree's own
    // menuitemcheckboxes exist, but nothing is captioned Collections.
    const treeItem = await screen.findByRole('menuitemcheckbox', { name: /Microscopy/ })
    const popover = treeItem.closest('.MuiPopper-root') as HTMLElement
    expect(within(popover).queryByText('Collections')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    expect(within(dialog).getByRole('checkbox', { name: 'Category' })).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: 'Collections' })).toBeInTheDocument()
  }, 30_000)

  it('clears the collection-home facet on Clear all and on hiding Location', async () => {
    const user = userEvent.setup()
    renderHomes()
    await screen.findByText('Blood Smear')

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Location' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Epithelium atlas' }))
    await user.keyboard('{Escape}')
    expect(await screen.findByText('Collection home: Epithelium atlas')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Blood Smear')).not.toBeInTheDocument())

    // Clear all drops the home selection too — every row returns.
    await user.click(within(filterBar).getByRole('button', { name: 'Clear all' }))
    expect(screen.queryByText('Collection home: Epithelium atlas')).not.toBeInTheDocument()
    await screen.findByText('Blood Smear')
    expect(screen.getByText('Loose slide')).toBeInTheDocument()

    // Re-select, then hide the Location column — the selection clears with it.
    await user.click(within(filterBar).getByRole('button', { name: 'Location' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Epithelium atlas' }))
    await user.keyboard('{Escape}')
    expect(await screen.findByText('Collection home: Epithelium atlas')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Location' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    expect(screen.queryByText('Collection home: Epithelium atlas')).not.toBeInTheDocument()
    expect(within(filterBar).queryByRole('button', { name: 'Location' })).not.toBeInTheDocument()
    await screen.findByText('Blood Smear')
    expect(screen.getByText('Loose slide')).toBeInTheDocument()
  }, 30_000)

  it('matches the Linked Collection facet on non-home memberships only', async () => {
    const user = userEvent.setup()
    // The atlas homes image 102 AND links image 101; Case Studies links 102.
    vi.mocked(fetchImages).mockResolvedValue([{ ...categoryImage }, { ...homedImage }])
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({
      101: [{ id: 12, name: 'Epithelium atlas' }],
      102: [
        { id: 12, name: 'Epithelium atlas' },
        { id: 5, name: 'Case Studies' },
      ],
    })
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionsEnabled
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Blood Smear')

    // Enable the Linked Collections column so its facet appears. Column visibility
    // persists across tests, so click only when it is not already on.
    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    const linked = within(dialog).getByRole('checkbox', {
      name: 'Linked Collections',
    }) as HTMLInputElement
    if (!linked.checked) await user.click(linked)
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(fetchImageCollectionsMap).toHaveBeenCalled())
    await screen.findByRole('columnheader', { name: 'Linked Collections' })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(await within(filterBar).findByRole('button', { name: 'Linked Collection' }))
    // Both collections surface as options — each links at least one row…
    await screen.findByRole('menuitemcheckbox', { name: 'Case Studies' })
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Epithelium atlas' }))
    await user.keyboard('{Escape}')

    // …but selecting the atlas matches only the row it LINKS (101), not the
    // row it homes (102) — homed rows answer to the Location facet.
    await waitFor(() => expect(screen.queryByText('Epithelium scan')).not.toBeInTheDocument())
    expect(screen.getByText('Linked Collection: Epithelium atlas')).toBeInTheDocument()
    expect(screen.getByText('Blood Smear')).toBeInTheDocument()
  }, 30_000)

  it('never offers a home-only collection as a Linked Collection option', async () => {
    const user = userEvent.setup()
    // The atlas's ONLY membership in the table is as image 102's home.
    vi.mocked(fetchImages).mockResolvedValue([{ ...homedImage }])
    vi.mocked(fetchImageCollectionsMap).mockResolvedValue({
      102: [
        { id: 12, name: 'Epithelium atlas' },
        { id: 5, name: 'Case Studies' },
      ],
    })
    render(
      <ManagePage
        categories={categories}
        programs={programs}
        groups={groups}
        collectionsEnabled
        collectionHomesEnabled
      />,
    )
    await screen.findByText('Epithelium scan')

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose image table columns' })
    const linked = within(dialog).getByRole('checkbox', {
      name: 'Linked Collections',
    }) as HTMLInputElement
    if (!linked.checked) await user.click(linked)
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(fetchImageCollectionsMap).toHaveBeenCalled())
    await screen.findByRole('columnheader', { name: 'Linked Collections' })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(await within(filterBar).findByRole('button', { name: 'Linked Collection' }))
    await screen.findByRole('menuitemcheckbox', { name: 'Case Studies' })
    expect(
      screen.queryByRole('menuitemcheckbox', { name: 'Epithelium atlas' }),
    ).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
  }, 30_000)
})
