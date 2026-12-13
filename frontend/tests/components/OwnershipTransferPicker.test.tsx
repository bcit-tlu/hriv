import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import OwnershipTransferPicker from '../../src/components/OwnershipTransferPicker'
import type { ApiUser } from '../../src/api'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchUsersPaged: vi.fn(),
  }
})

import { fetchUsersPaged } from '../../src/api'

function person(id: number, name: string, role: string, active = true): ApiUser {
  return {
    id,
    name,
    email: `${name.toLowerCase().replaceAll(' ', '.')}@example.ca`,
    role,
    active,
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
    last_access: null,
    metadata_extra: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

const collections = [
  { id: 7, name: 'Histology Set', type: 'sequence' },
  { id: 9, name: 'Gross Anatomy', type: 'synchronized' },
]

function renderPicker(overrides: Partial<Parameters<typeof OwnershipTransferPicker>[0]> = {}) {
  return render(
    <OwnershipTransferPicker
      collections={collections}
      excludeUserIds={[]}
      value={null}
      onChange={vi.fn()}
      {...overrides}
    />,
  )
}

describe('OwnershipTransferPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lists the affected collections and loads eligible targets', async () => {
    vi.mocked(fetchUsersPaged).mockResolvedValue({
      items: [person(5, 'Zed Instructor', 'instructor'), person(3, 'Ann Admin', 'admin')],
      total: 2,
    })
    renderPicker()

    expect(screen.getByText('Histology Set')).toBeInTheDocument()
    expect(screen.getByText('Gross Anatomy')).toBeInTheDocument()
    expect(await screen.findByRole('combobox')).toBeInTheDocument()
  })

  it('filters to active admins/instructors outside the excluded set, sorted by name', async () => {
    const actor = userEvent.setup()
    vi.mocked(fetchUsersPaged).mockResolvedValue({
      items: [
        person(5, 'Zed Instructor', 'instructor'),
        person(3, 'Ann Admin', 'admin'),
        person(4, 'Stu Student', 'student'),
        person(6, 'Inactive Prof', 'instructor', false),
        person(1, 'Departing Admin', 'admin'),
      ],
      total: 5,
    })
    renderPicker({ excludeUserIds: [1] })

    await actor.click(await screen.findByRole('combobox'))
    const options = await screen.findAllByRole('option')
    const labels = options.map((o) => o.textContent ?? '')
    expect(labels.some((t) => t.includes('Ann Admin'))).toBe(true)
    expect(labels.some((t) => t.includes('Zed Instructor'))).toBe(true)
    expect(labels.some((t) => t.includes('Stu Student'))).toBe(false)
    expect(labels.some((t) => t.includes('Inactive Prof'))).toBe(false)
    expect(labels.some((t) => t.includes('Departing Admin'))).toBe(false)
    // Sorted: Ann Admin before Zed Instructor
    expect(labels[0]).toContain('Ann Admin')
  })

  it('calls onChange with the chosen person', async () => {
    const actor = userEvent.setup()
    const onChange = vi.fn()
    const instructor = person(5, 'Zed Instructor', 'instructor')
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [instructor], total: 1 })
    renderPicker({ onChange })

    await actor.click(await screen.findByRole('combobox'))
    await actor.click(await screen.findByRole('option', { name: /Zed Instructor/ }))
    expect(onChange).toHaveBeenCalledWith(instructor)
  })

  it('shows the empty-options message when nobody is eligible', async () => {
    const actor = userEvent.setup()
    vi.mocked(fetchUsersPaged).mockResolvedValue({
      items: [person(4, 'Stu Student', 'student')],
      total: 1,
    })
    renderPicker()

    await actor.click(await screen.findByRole('combobox'))
    expect(await screen.findByText('No active admins or instructors available')).toBeInTheDocument()
  })

  it('reports a directory load failure', async () => {
    vi.mocked(fetchUsersPaged).mockRejectedValue(new Error('offline'))
    renderPicker()

    expect(
      await screen.findByText('Failed to load people. Close the dialog and try again.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('uses the singular lead-in for one collection', async () => {
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [], total: 0 })
    renderPicker({ collections: [collections[0]] })

    expect(
      screen.getByText('This collection holds images and would be left without an eligible owner:'),
    ).toBeInTheDocument()
  })
})
