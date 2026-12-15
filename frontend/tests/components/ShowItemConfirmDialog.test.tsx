import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ShowItemConfirmDialog from '../../src/components/ShowItemConfirmDialog'
import type { Group, Program } from '../../src/types'
import { makeCategory } from '../helpers/fixtures'

const PROGRAMS: Program[] = [
  { id: 1, name: 'Program A', oidc_group: null, created_at: '', updated_at: '' },
  { id: 2, name: 'Program B', oidc_group: null, created_at: '', updated_at: '' },
]

const GROUPS: Group[] = [
  {
    id: 10,
    name: 'Cohort 1',
    description: null,
    createdByUserId: 7,
    memberIds: [],
    instructorIds: [7],
    createdAt: '',
    updatedAt: '',
  },
]

describe('ShowItemConfirmDialog', () => {
  it('names the audience a Public show restores', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="public"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Show collection?' })).toBeVisible()
    expect(screen.getByText('Students in all programs will see this.')).toBeVisible()
  })

  it('uses the Board noun in the title', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="board"
        visibility="public"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('dialog', { name: 'Show Board?' })).toBeVisible()
  })

  it('names the kept program and group scope a Restricted show restores', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="restricted"
        programIds={[1, 2]}
        groupIds={[10]}
        programs={PROGRAMS}
        groups={GROUPS}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText(/meet all/)).toBeVisible()
    expect(screen.getByText('Collection · Program')).toBeVisible()
    expect(screen.getByText('Program A')).toBeVisible()
    expect(screen.getByText('or')).toBeVisible()
    expect(screen.getByText('Program B')).toBeVisible()
    expect(screen.getByText('Collection · Group')).toBeVisible()
    expect(screen.getByText('Cohort 1')).toBeVisible()
  })

  it('keeps independent ancestor, child and collection membership requirements', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="restricted"
        categoryId={2}
        categories={[
          makeCategory({
            label: 'Design',
            programIds: [1],
            children: [makeCategory({ id: 2, parentId: 1, label: 'Studio', programIds: [2] })],
          }),
        ]}
        groupIds={[10]}
        programs={PROGRAMS}
        groups={GROUPS}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    for (const name of [
      'Design · Program',
      'Studio · Program',
      'Program A',
      'Program B',
      'Collection · Group',
      'Cohort 1',
    ]) {
      expect(screen.getByText(name)).toBeVisible()
    }
    expect(screen.getByText(/meet all/)).toBeInTheDocument()
    expect(screen.queryByText(/all programs/)).toBeNull()
  })

  it('does not promise access for an unresolved category or hidden ancestor', () => {
    const props = {
      open: true,
      item: 'collection' as const,
      visibility: 'public' as const,
      categoryId: 2,
      onConfirm: vi.fn(),
      onCancel: vi.fn(),
    }
    const { rerender } = render(<ShowItemConfirmDialog {...props} />)
    expect(screen.getByText(/could not be determined/)).toBeVisible()
    expect(screen.queryByText(/all programs/)).toBeNull()
    rerender(
      <ShowItemConfirmDialog
        {...props}
        categories={[
          makeCategory({
            status: 'hidden',
            label: 'Design',
            children: [makeCategory({ id: 2, parentId: 1 })],
          }),
        ]}
      />,
    )
    expect(screen.getByText(/"Design" is hidden/)).toBeVisible()
    expect(screen.queryByText(/all programs/)).toBeNull()
  })

  it('keeps unresolved scope IDs restrictive instead of promising all programs', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="restricted"
        programIds={[99]}
        programs={PROGRAMS}
        groups={GROUPS}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Program 99')).toBeVisible()
    expect(screen.queryByText(/all programs/)).toBeNull()
  })

  it('fires onConfirm and onCancel from the action buttons', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="public"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('locks both buttons while a save is in flight', () => {
    render(
      <ShowItemConfirmDialog
        open
        item="collection"
        visibility="public"
        busy
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  })
})
