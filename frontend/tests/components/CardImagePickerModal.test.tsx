import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CardImagePickerModal from '../../src/components/CardImagePickerModal'
import type { Category } from '../../src/types'

const category: Category = {
  id: 1,
  label: 'Architecture',
  parentId: null,
  children: [
    {
      id: 2,
      label: 'Italian',
      parentId: 1,
      children: [],
      images: [
        {
          id: 20,
          name: 'nested-img.jpg',
          thumb: '/t/20',
          tileSources: '/tiles/20',
          active: true,
          sortOrder: 0,
          version: 1,
        },
      ],
      programIds: [],
      groupIds: [],
      sortOrder: 0,
      version: 1,
    },
  ],
  images: [
    {
      id: 10,
      name: 'root-img.jpg',
      thumb: '/t/10',
      tileSources: '/tiles/10',
      active: true,
      sortOrder: 0,
      version: 1,
    },
  ],
  programIds: [],
  groupIds: [],
  sortOrder: 0,
  version: 1,
}

const visibilityCategory: Category = {
  id: 10,
  label: 'Root',
  parentId: null,
  children: [
    {
      id: 11,
      label: 'Hidden Child',
      parentId: 10,
      children: [],
      images: [
        {
          id: 30,
          name: 'hidden-child-img.jpg',
          thumb: '/t/30',
          tileSources: '/tiles/30',
          active: true,
          sortOrder: 0,
          version: 1,
        },
      ],
      programIds: [],
      groupIds: [],
      status: 'hidden',
      sortOrder: 0,
      version: 1,
    },
    {
      id: 12,
      label: 'Restricted Child',
      parentId: 10,
      children: [
        {
          id: 13,
          label: 'Open Grandchild',
          parentId: 12,
          children: [],
          images: [
            {
              id: 40,
              name: 'inherited-restriction-img.jpg',
              thumb: '/t/40',
              tileSources: '/tiles/40',
              active: true,
              sortOrder: 0,
              version: 1,
            },
          ],
          programIds: [],
          groupIds: [],
          sortOrder: 0,
          version: 1,
        },
      ],
      images: [],
      programIds: [5],
      groupIds: [],
      sortOrder: 0,
      version: 1,
    },
  ],
  images: [
    {
      id: 20,
      name: 'open-img.jpg',
      thumb: '/t/20',
      tileSources: '/tiles/20',
      active: true,
      sortOrder: 0,
      version: 1,
    },
    {
      id: 21,
      name: 'inactive-img.jpg',
      thumb: '/t/21',
      tileSources: '/tiles/21',
      active: false,
      sortOrder: 0,
      version: 1,
    },
  ],
  programIds: [],
  groupIds: [],
  sortOrder: 0,
  version: 1,
}

const emptyCategory: Category = {
  id: 3,
  label: 'Empty',
  parentId: null,
  children: [],
  images: [],
  programIds: [],
  groupIds: [],
  sortOrder: 0,
  version: 1,
}

describe('CardImagePickerModal', () => {
  it('renews an expired saved preview via the category, without replacing a local draft', async () => {
    const path = '/api/covers/categories/3/0123456789abcdef0123456789abcdef'
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ id: 3, card_thumb: `${path}#token=fresh` }))
      .mockResolvedValueOnce(new Response('jpeg'))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:preview'
        static revokeObjectURL = vi.fn()
      },
    )
    try {
      const user = userEvent.setup()
      render(
        <CardImagePickerModal
          open
          onClose={vi.fn()}
          onSave={vi.fn()}
          category={{ ...emptyCategory, hasCustomCover: true, cardThumb: `${path}#token=expired` }}
          currentImageId={null}
        />,
      )
      await waitFor(() =>
        expect(screen.getByAltText('Custom cover preview')).toHaveAttribute('src', 'blob:preview'),
      )
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([path, '/api/categories/3', path])
      await user.upload(
        screen.getByLabelText('Custom cover file'),
        new File(['photo'], 'tile.png', { type: 'image/png' }),
      )
      await screen.findByText('New cover')
      expect(screen.getByAltText('Custom cover preview')).toHaveAttribute(
        'src',
        'data:image/png;base64,cGhvdG8=',
      )
      expect(fetch).toHaveBeenCalledTimes(3)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('previews a standalone cover on an empty category and waits for Save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={onSave}
        category={emptyCategory}
        currentImageId={null}
      />,
    )
    await user.upload(
      screen.getByLabelText('Custom cover file'),
      new File(['photo'], 'tile.png', { type: 'image/png' }),
    )
    const preview = await screen.findByAltText('Custom cover preview')
    expect(preview).toHaveAttribute('src', 'data:image/png;base64,cGhvdG8=')
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(null, preview.getAttribute('src'))
  })

  it('clears an existing upload even without a member pin', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={onSave}
        category={{ ...emptyCategory, hasCustomCover: true, cardThumb: '/cover' }}
        currentImageId={null}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Use custom cover' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(null)
  })

  it('renders image list from category and children', () => {
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={vi.fn()}
        category={category}
        currentImageId={null}
      />,
    )
    expect(screen.getByText('Choose Card Image')).toBeInTheDocument()
    expect(screen.getByText('root-img.jpg')).toBeInTheDocument()
    expect(screen.getByText('nested-img.jpg')).toBeInTheDocument()
    // Category breadcrumbs
    expect(screen.getByText('Architecture')).toBeInTheDocument()
    expect(screen.getByText('Architecture : Italian')).toBeInTheDocument()
  })

  it('shows empty state when no images exist', () => {
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={vi.fn()}
        category={emptyCategory}
        currentImageId={null}
      />,
    )
    expect(screen.getByText(/no images available/i)).toBeInTheDocument()
  })

  it('selects an image and calls onSave', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={onSave}
        category={category}
        currentImageId={null}
      />,
    )

    await user.click(screen.getByText('root-img.jpg'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(10)
  })

  it('shows Clear button when an image is selected', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={onSave}
        category={category}
        currentImageId={10}
      />,
    )

    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(null)
  })

  it('flags images that are not student-visible (#1609)', () => {
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={vi.fn()}
        category={visibilityCategory}
        currentImageId={null}
      />,
    )
    const icons = screen.getAllByTestId('limited-visibility-icon')
    // inactive image + hidden child + restricted grandchild (inherited).
    expect(icons).toHaveLength(3)
    for (const name of [
      'inactive-img.jpg',
      'hidden-child-img.jpg',
      'inherited-restriction-img.jpg',
    ]) {
      const row = screen.getByText(name).closest('tr')!
      expect(row.querySelector('[data-testid="limited-visibility-icon"]')).not.toBeNull()
    }
    expect(screen.queryByText(/Hidden or restricted for some students/)).not.toBeInTheDocument()
  })

  it('ignores clicks on hidden rows but allows restricted images', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={onSave}
        category={visibilityCategory}
        currentImageId={20}
      />,
    )
    for (const name of ['inactive-img.jpg', 'hidden-child-img.jpg']) {
      expect(screen.getByRole('radio', { name })).toBeDisabled()
      await user.click(screen.getByText(name))
      expect(screen.getByRole('radio', { name: 'open-img.jpg' })).toBeChecked()
    }
    await user.click(screen.getByRole('radio', { name: 'inherited-restriction-img.jpg' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(40)
  })

  it('allows clearing a cover hidden by a parent but not saving it again', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <CardImagePickerModal
        open
        parentHidden
        onClose={vi.fn()}
        onSave={onSave}
        category={visibilityCategory}
        currentImageId={20}
      />,
    )
    expect(screen.getByRole('radio', { name: 'open-img.jpg' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(null)
  })

  it('does not flag unrestricted active images', () => {
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={vi.fn()}
        category={visibilityCategory}
        currentImageId={null}
      />,
    )
    const openRow = screen.getByText('open-img.jpg').closest('tr')!
    expect(openRow.querySelector('[data-testid="limited-visibility-icon"]')).toBeNull()
  })

  it('explains cover visibility only in the tooltip on a flagged image', async () => {
    const user = userEvent.setup()
    render(
      <CardImagePickerModal
        open
        onClose={vi.fn()}
        onSave={vi.fn()}
        category={visibilityCategory}
        currentImageId={null}
      />,
    )
    const explanation =
      'Access to this image is restricted by program or group. Everyone who can view this category can see the cover. This does not change who can open the original image.'
    expect(screen.queryByText(explanation)).not.toBeInTheDocument()
    await user.hover(screen.getByRole('img', { name: explanation }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(explanation)
  })

  it('cancel calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <CardImagePickerModal
        open
        onClose={onClose}
        onSave={vi.fn()}
        category={category}
        currentImageId={null}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
