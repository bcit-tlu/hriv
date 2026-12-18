import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import MoveOriginalsDialog from '../../src/components/MoveOriginalsDialog'
import { makeCategory, makeCollectionSummary } from '../helpers/fixtures'

const home = makeCollectionSummary({
  id: 10,
  name: 'Course',
  type: 'sequence',
  visibility: 'public',
  categoryId: 3,
  version: 5,
})

describe('MoveOriginalsDialog', () => {
  const shared = makeCollectionSummary({
    ...home,
    visibility: 'restricted',
    programIds: [8],
    owners: [...home.owners, { kind: 'user', role: 'student', userId: 7, name: 'Maya' }],
  })

  it('shows the student owner exception even when general restrictions match', () => {
    render(
      <MoveOriginalsDialog
        categories={[makeCategory({ id: 1, programIds: [8] }), makeCategory({ id: 3 })]}
        rows={[{ image: { id: 7, name: 'Slide', categoryId: 1 }, destinations: [shared] }]}
        onCancel={vi.fn()}
        onMove={vi.fn()}
      />,
    )
    expect(screen.getByRole('group', { name: 'Destination' })).toHaveTextContent(
      /Student co-owner Maya:\s*Unrestricted/,
    )
    expect(screen.queryByTitle(/^Program:/)).toBeNull()
  })

  it('keeps filing restrictions on a hidden source that a student owns', () => {
    const source = { ...shared, hidden: true }
    render(
      <MoveOriginalsDialog
        categories={[makeCategory({ id: 3, groupIds: [4], collections: [source] })]}
        groups={[{ id: 4, name: 'Studio' }]}
        rows={[
          {
            image: { id: 7, name: 'Slide', homeCollectionId: source.id },
            destinations: [{ ...home, id: 11 }],
          },
        ]}
        onCancel={vi.fn()}
        onMove={vi.fn()}
      />,
    )
    expect(screen.getByRole('group', { name: 'Source' })).toHaveTextContent(
      /Student co-owner Maya:\s*Studio/,
    )
    expect(screen.queryByText('Unrestricted')).toBeNull()
  })

  it.each([{ status: 'hidden' as const }, { programIds: [8] }])(
    'does not claim an owner bypasses the filing category %j',
    (scope) => {
      render(
        <MoveOriginalsDialog
          categories={[makeCategory({ id: 3, ...scope })]}
          rows={[{ image: { id: 7, name: 'Slide', categoryId: 3 }, destinations: [shared] }]}
          onCancel={vi.fn()}
          onMove={vi.fn()}
        />,
      )
      expect(screen.queryByText(/Student co-owner/)).toBeNull()
    },
  )

  it('leaves all originals in place when the last suggested move is deselected', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    const onCancel = vi.fn()
    render(
      <MoveOriginalsDialog
        categories={[makeCategory({ id: 3, collections: [home] })]}
        rows={[{ image: { id: 7, name: 'Slide', categoryId: 1 }, destinations: [home] }]}
        categoryTotal={3}
        onCancel={onCancel}
        onMove={onMove}
      />,
    )
    await user.selectOptions(screen.getByRole('combobox'), '0')
    expect(screen.getByRole('button', { name: 'Move 0 originals' })).toBeDisabled()
    expect(screen.queryByRole('group', { name: 'Destination' })).toBeNull()
    expect(screen.getByText(/3 staying.*2 not linked/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('does not describe an unresolved collection home as unrestricted', () => {
    render(
      <MoveOriginalsDialog
        categories={[makeCategory({ id: 3, programIds: [8], collections: [home] })]}
        programs={[{ id: 8, name: 'Design' }]}
        rows={[{ image: { id: 7, name: 'Slide', homeCollectionId: 12 }, destinations: [home] }]}
        onCancel={vi.fn()}
        onMove={vi.fn()}
      />,
    )
    expect(screen.getByRole('group', { name: 'Source' })).toHaveTextContent('Access unavailable')
    const destination = screen.getByRole('group', { name: 'Destination' })
    expect(within(destination).getByTitle('Program: Design (inherited)')).toBeInTheDocument()
    expect(screen.queryByText('Unrestricted')).toBeNull()
  })
})
