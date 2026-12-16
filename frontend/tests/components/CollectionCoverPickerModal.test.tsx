import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CollectionCoverPickerModal from '../../src/components/CollectionCoverPickerModal'
import { makeCategory, makeCollectionSummary, makeImage } from '../helpers/fixtures'

const members = [makeImage({ id: 11, name: 'Frontal' }), makeImage({ id: 12, name: 'Lateral' })]

function renderPicker(overrides: Partial<Parameters<typeof CollectionCoverPickerModal>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    onSave: vi.fn(),
    images: members,
    currentImageId: null,
    currentBlank: false,
    ...overrides,
  }
  render(<CollectionCoverPickerModal {...props} />)
  return props
}

describe('CollectionCoverPickerModal', () => {
  it('replaces a custom cover without adding a member', async () => {
    const user = userEvent.setup()
    const props = renderPicker({ images: [], currentCustomCover: '/cover', canUpload: true })
    expect(screen.getByRole('button', { name: 'Replace cover' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.upload(
      screen.getByLabelText('Custom cover file'),
      new File(['photo'], 'tile.jpg', { type: 'image/jpeg' }),
    )
    await screen.findByText('New cover')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(null, false, 'data:image/jpeg;base64,cGhvdG8=')
  })

  it('keeps member and fallback choices available without upload privileges', () => {
    const props = renderPicker({ currentCustomCover: '/cover' })
    expect(screen.queryByLabelText('Custom cover file')).toBeNull()
    expect(screen.getByRole('radio', { name: 'Use custom cover' })).toBeChecked()
    fireEvent.click(screen.getByText('Automatic'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(null, false)
  })

  it('rejects an oversized upload without changing the selection', async () => {
    const user = userEvent.setup()
    const props = renderPicker({ canUpload: true, currentImageId: 11 })
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('Custom cover file'), big)
    expect(screen.getByRole('alert')).toHaveTextContent('5 MB')
    expect(screen.getByRole('radio', { name: /Frontal/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onSave).not.toHaveBeenCalled()
  })

  it('blocks hidden member rows and lets the editor replace a hidden pin', () => {
    const props = renderPicker({
      categories: [makeCategory({ id: 7, status: 'hidden' })],
      images: [
        makeImage({ id: 13, name: 'Inactive', active: false }),
        makeImage({ id: 14, name: 'Hidden category member', categoryId: 7 }),
        ...members,
      ],
      currentImageId: 13,
    })
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(screen.getByText('Frontal'))
    for (const name of ['Inactive', 'Hidden category member']) {
      expect(screen.getByRole('radio', { name: `Use ${name} as the cover image` })).toBeDisabled()
      fireEvent.click(screen.getByText(name))
      expect(screen.getByRole('radio', { name: /Frontal/ })).toBeChecked()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(11, false)
  })

  it('uses the home collection and its ancestors to flag hidden images', () => {
    renderPicker({
      categories: [
        makeCategory({
          id: 7,
          status: 'hidden',
          children: [
            makeCategory({
              id: 8,
              collections: [makeCollectionSummary({ id: 42, categoryId: 8 })],
            }),
          ],
        }),
        makeCategory({
          id: 9,
          collections: [
            makeCollectionSummary({ id: 43, categoryId: 9, hidden: true }),
            makeCollectionSummary({ id: 44, categoryId: 9 }),
          ],
        }),
      ],
      images: [42, 43, 44].map((id) =>
        makeImage({ id, name: `Member ${id}`, categoryId: null, homeCollectionId: id }),
      ),
    })
    expect(screen.getByRole('radio', { name: /Member 42/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /Member 43/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /Member 44/ })).toBeEnabled()
  })

  it('distinguishes hidden and visible unfiled homes, including linked members', () => {
    renderPicker({
      currentImageId: 1,
      images: [1, 2].map((id) =>
        makeImage({
          id,
          name: `Original ${id}`,
          categoryId: null,
          homeCollectionId: id,
          location: {
            categoryPath: null,
            homeCollectionId: id,
            homeCollectionName: `Unfiled ${id}`,
            homeCollectionHidden: id === 1,
          },
        }),
      ),
    })
    expect(screen.getByRole('radio', { name: /Original 1/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(screen.getByText('Original 2'))
    fireEvent.click(screen.getByText('Original 1'))
    expect(screen.getByRole('radio', { name: /Original 2/ })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('saves the picked member id and clears the blank flag', () => {
    const props = renderPicker()
    const modal = screen.getByRole('dialog')
    expect(within(modal).getByText('Choose Cover Image')).toBeInTheDocument()
    fireEvent.click(within(modal).getByText('Lateral'))
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(12, false)
  })

  it('starts on the pinned member and Automatic restores the fallback', () => {
    const props = renderPicker({ currentImageId: 11 })
    const modal = screen.getByRole('dialog')
    const pinnedRow = within(modal).getByText('Frontal').closest('tr')!
    expect(within(pinnedRow).getByRole('radio')).toBeChecked()
    fireEvent.click(within(modal).getByText('Automatic'))
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(null, false)
  })

  it('pre-selects Automatic when no cover is pinned', () => {
    renderPicker()
    const modal = screen.getByRole('dialog')
    const autoRow = within(modal).getByText('Automatic').closest('tr')!
    expect(within(autoRow).getByRole('radio')).toBeChecked()
  })

  it('pre-selects None on a blank cover and saves the blank flag', () => {
    const props = renderPicker({ currentBlank: true })
    const modal = screen.getByRole('dialog')
    const noneRow = within(modal).getByText('None').closest('tr')!
    expect(within(noneRow).getByRole('radio')).toBeChecked()
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(null, true)
  })

  it('picking None then a member saves the member with no blank flag', () => {
    const props = renderPicker({ currentBlank: true })
    const modal = screen.getByRole('dialog')
    fireEvent.click(within(modal).getByText('Frontal'))
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(11, false)
  })

  it('shows the empty state when the collection has no visible members', () => {
    renderPicker({ images: [] })
    expect(screen.getByText('No images available in this collection.')).toBeInTheDocument()
  })

  it('keeps the state options selectable when the collection is empty', () => {
    const props = renderPicker({ images: [] })
    const modal = screen.getByRole('dialog')
    fireEvent.click(within(modal).getByText('None'))
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }))
    expect(props.onSave).toHaveBeenCalledWith(null, true)
  })

  it('Cancel closes without saving', () => {
    const props = renderPicker()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onSave).not.toHaveBeenCalled()
  })
})
