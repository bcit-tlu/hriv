import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ShowItemConfirmDialog from '../../src/components/ShowItemConfirmDialog'
import type { Group, Program } from '../../src/types'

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
    expect(
      screen.getByText('Students in Program A, Program B and Cohort 1 will see this.'),
    ).toBeVisible()
  })

  it('falls back to the Public wording when stored ids no longer resolve', () => {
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
    expect(screen.getByText('Students in all programs will see this.')).toBeVisible()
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
