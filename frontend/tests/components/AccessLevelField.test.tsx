import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccessLevelField from '../../src/components/AccessLevelField'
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
  {
    id: 11,
    name: 'Cohort 2',
    description: null,
    createdByUserId: 8,
    memberIds: [],
    instructorIds: [8],
    createdAt: '',
    updatedAt: '',
  },
]

function levelRadio(name: RegExp) {
  return screen.getByRole('radio', { name })
}

describe('AccessLevelField — offered options', () => {
  it('offers the full ladder to a curator on a collection', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="instructor"
      />,
    )
    expect(levelRadio(/^Private/)).toBeEnabled()
    expect(levelRadio(/^Hidden/)).toBeEnabled()
    expect(levelRadio(/^Restricted/)).toBeEnabled()
    expect(levelRadio(/^Public/)).toBeEnabled()
    expect(levelRadio(/^Public/)).toBeChecked()
  })

  it('offers a student only Private and Public', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="student"
      />,
    )
    expect(levelRadio(/^Private/)).toBeEnabled()
    expect(levelRadio(/^Public/)).toBeEnabled()
    expect(screen.queryByRole('radio', { name: /^Hidden/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /^Restricted/ })).toBeNull()
  })

  it('never offers Private on a category', () => {
    render(
      <AccessLevelField
        item="category"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="admin"
      />,
    )
    expect(screen.queryByRole('radio', { name: /^Private/ })).toBeNull()
    expect(levelRadio(/^Hidden/)).toBeEnabled()
    expect(levelRadio(/^Restricted/)).toBeEnabled()
    expect(levelRadio(/^Public/)).toBeEnabled()
  })

  it('withholds Private from a curator on a collection while the flag is off', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="instructor"
        accessLevelsEnabled={false}
      />,
    )
    expect(screen.queryByRole('radio', { name: /^Private/ })).toBeNull()
  })

  it('still renders the current Private level when the flag is off', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="private"
        hidden={false}
        onLevelChange={vi.fn()}
        role="instructor"
        accessLevelsEnabled={false}
      />,
    )
    // The current level always renders — it disappears once the caller
    // picks another, so a flag-off curator cannot re-select it.
    expect(levelRadio(/^Private/)).toBeChecked()
  })

  it('disables Private on a filed item with the unfile reason', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="admin"
        filed
      />,
    )
    expect(levelRadio(/^Private/)).toBeDisabled()
    expect(screen.getByText(/remove it from the category to make it Private/)).toBeVisible()
  })
})

describe('AccessLevelField — authority rules', () => {
  it('disables every option without scope authority and explains why', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="student"
        canChangeScope={false}
      />,
    )
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
    expect(
      screen.getByText(/Only an owner can change who this collection is visible to/),
    ).toBeVisible()
  })

  it('keeps the stored audience clickable for a hider so a pure show needs no scope authority', async () => {
    const onLevelChange = vi.fn()
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden
        onLevelChange={onLevelChange}
        role="instructor"
        canChangeScope={false}
      />,
    )
    const publicOption = levelRadio(/^Public/)
    expect(publicOption).toBeEnabled()
    await userEvent.click(publicOption)
    expect(onLevelChange).toHaveBeenCalledWith('public')
  })

  it('renders the current Hidden level disabled for a non-hider with the staff reason', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden
        onLevelChange={vi.fn()}
        role="student"
        canHide={false}
      />,
    )
    const hiddenOption = levelRadio(/^Hidden/)
    expect(hiddenOption).toBeChecked()
    expect(hiddenOption).toBeDisabled()
    expect(screen.getByText(/only admins and instructors can show it/)).toBeVisible()
  })

  it('disables Hidden with a caller-supplied reason', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onLevelChange={vi.fn()}
        role="admin"
        hiddenDisabledReason="Already hidden by a hidden category."
      />,
    )
    expect(levelRadio(/^Hidden/)).toBeDisabled()
    expect(screen.getByText('Already hidden by a hidden category.')).toBeVisible()
  })

  it('reports the picked level through onLevelChange', async () => {
    const onLevelChange = vi.fn()
    render(
      <AccessLevelField
        item="board"
        audience="public"
        hidden={false}
        onLevelChange={onLevelChange}
        role="admin"
      />,
    )
    await userEvent.click(levelRadio(/^Private/))
    expect(onLevelChange).toHaveBeenCalledWith('private')
  })
})

describe('AccessLevelField — restricted picks', () => {
  const restricted = (extra: Partial<Parameters<typeof AccessLevelField>[0]> = {}) => (
    <AccessLevelField
      item="collection"
      audience="restricted"
      hidden={false}
      onLevelChange={vi.fn()}
      role="instructor"
      userId={7}
      programs={PROGRAMS}
      groups={GROUPS}
      onProgramToggle={vi.fn()}
      onGroupToggle={vi.fn()}
      {...extra}
    />
  )

  it('renders program and group chips for a curator and toggles them', async () => {
    const onProgramToggle = vi.fn()
    const onGroupToggle = vi.fn()
    render(restricted({ onProgramToggle, onGroupToggle }))
    await userEvent.click(screen.getByRole('button', { name: 'Program A' }))
    expect(onProgramToggle).toHaveBeenCalledWith(1)
    await userEvent.click(screen.getByRole('button', { name: 'Cohort 1' }))
    expect(onGroupToggle).toHaveBeenCalledWith(10)
  })

  it('hides the picks for a student even on a restricted audience', () => {
    render(restricted({ role: 'student' }))
    expect(screen.queryByRole('button', { name: 'Program A' })).toBeNull()
  })

  it('disables groups the instructor does not manage and explains the rule', () => {
    render(restricted())
    expect(screen.getByRole('button', { name: 'Cohort 1' })).toBeEnabled()
    // A disabled chip is no longer a button — assert the disabled styling.
    expect(screen.getByText('Cohort 2').closest('[data-testid="group-chip"]')).toHaveClass(
      'Mui-disabled',
    )
    expect(screen.getByText(/You can only restrict to groups you manage/)).toBeVisible()
  })

  it('greys the picks under a hidden restricted audience instead of clearing them', () => {
    render(restricted({ hidden: true, selectedProgramIds: new Set([1]) }))
    // Hidden keeps the stored picks visible but inert — a show restores them.
    expect(screen.getByText('Program A').closest('[data-testid="program-chip"]')).toHaveClass(
      'Mui-disabled',
    )
    expect(screen.getByRole('radio', { name: /^Hidden/ })).toBeChecked()
  })

  it('warns when Restricted has no picks and no inherited scope', () => {
    render(restricted())
    expect(
      screen.getByText(/Select at least one program or group, or choose Public instead/),
    ).toBeVisible()
  })

  it('explains the dual program+group gate once both are picked', () => {
    render(restricted({ selectedProgramIds: new Set([1]), selectedGroupIds: new Set([10]) }))
    // The emphasis splits the sentence — match on the alert's full text.
    expect(screen.getByRole('alert')).toHaveTextContent(
      'must be in a listed program and a listed group',
    )
  })

  it('does not warn about empty picks when inherited scope carries them', () => {
    render(restricted({ inheritedProgramIds: [1] }))
    expect(
      screen.queryByText(/Select at least one program or group, or choose Public instead/),
    ).toBeNull()
  })
})
