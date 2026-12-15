import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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

function audienceRadio(name: RegExp) {
  return screen.getByRole('radio', { name })
}

describe('AccessLevelField — offered options', () => {
  it('offers the three audiences to a curator on a collection — Hidden is not one', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="instructor"
      />,
    )
    expect(audienceRadio(/^Private/)).toBeEnabled()
    expect(audienceRadio(/^Restricted/)).toBeEnabled()
    expect(audienceRadio(/^Public/)).toBeEnabled()
    expect(audienceRadio(/^Public/)).toBeChecked()
    // Hidden rides the dialog's header Hide/Show button (#2028), not a radio.
    expect(screen.queryByRole('radio', { name: /^Hidden/ })).toBeNull()
  })

  it('offers a student only Private and Public', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="student"
      />,
    )
    expect(audienceRadio(/^Private/)).toBeEnabled()
    expect(audienceRadio(/^Public/)).toBeEnabled()
    expect(screen.queryByRole('radio', { name: /^Hidden/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /^Restricted/ })).toBeNull()
  })

  it('never offers Private on a category', () => {
    render(
      <AccessLevelField
        item="category"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
      />,
    )
    expect(screen.queryByRole('radio', { name: /^Private/ })).toBeNull()
    expect(audienceRadio(/^Restricted/)).toBeEnabled()
    expect(audienceRadio(/^Public/)).toBeEnabled()
  })

  it('withholds Private from a curator on a collection while the flag is off', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="instructor"
        accessLevelsEnabled={false}
      />,
    )
    expect(screen.queryByRole('radio', { name: /^Private/ })).toBeNull()
  })

  it('still renders the current Private audience when the flag is off', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="private"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="instructor"
        accessLevelsEnabled={false}
      />,
    )
    // The current audience always renders — it disappears once the caller
    // picks another, so a flag-off curator cannot re-select it.
    expect(audienceRadio(/^Private/)).toBeChecked()
  })

  it('disables Private on a filed item with the unfile reason', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
      />,
    )
    expect(audienceRadio(/^Private/)).toBeDisabled()
    expect(screen.getByText(/remove it from the category to make it Private/)).toBeVisible()
  })

  it('disables Private on a holder with the move-images-out reason (#2101, decision 11)', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        holdsImages
      />,
    )
    expect(audienceRadio(/^Private/)).toBeDisabled()
    expect(screen.getByText(/move its images out first to make it Private/)).toBeVisible()
  })

  it('prefers the holder reason over the filed reason when both apply', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
        holdsImages
      />,
    )
    expect(screen.getByText(/move its images out first to make it Private/)).toBeVisible()
    expect(screen.queryByText(/remove it from the category/)).toBeNull()
  })

  it('offers Private enabled without a caption when unfileOnPrivate is set (#2102 follow-up)', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
        unfileOnPrivate
      />,
    )
    expect(audienceRadio(/^Private/)).toBeEnabled()
    // The consequence surfaces in an info box on selection, not a caption —
    // nothing under the unselected option.
    expect(screen.queryByText(/Personal Collections/)).toBeNull()
    expect(screen.queryByText(/only you/)).toBeNull()
    expect(screen.queryByText(/remove it from the category/)).toBeNull()
  })

  it('reveals the unfile info box when Private is selected with unfileOnPrivate', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="private"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
        unfileOnPrivate
      />,
    )
    expect(
      screen.getByText(/Collection will move from this category to your Personal Collections/),
    ).toBeVisible()
  })

  it('keeps a filed holder locked out of Private even with unfileOnPrivate (decision 11)', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
        unfileOnPrivate
        holdsImages
      />,
    )
    expect(audienceRadio(/^Private/)).toBeDisabled()
    expect(screen.getByText(/move its images out first to make it Private/)).toBeVisible()
    expect(screen.queryByText(/Personal Collections/)).toBeNull()
  })

  it('drops the co-owner descriptor too when unfileOnPrivate is set', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="private"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="admin"
        filed
        unfileOnPrivate
        hasCoOwners
      />,
    )
    expect(screen.queryByText(/only owners/)).toBeNull()
    expect(
      screen.getByText(/Collection will move from this category to your Personal Collections/),
    ).toBeVisible()
  })
})

describe('AccessLevelField — authority rules', () => {
  it('disables every option without scope authority and explains why', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden={false}
        onAudienceChange={vi.fn()}
        role="student"
        canChangeScope={false}
      />,
    )
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
    expect(
      screen.getByText(/Only an owner can change who this collection is visible to/),
    ).toBeVisible()
  })

  it('keeps the audience locked without scope authority even while hidden', () => {
    // Showing is the header button's job (hide authority, #2028) — the radio
    // only writes `visibility`, which stays scope-gated under the flag.
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden
        onAudienceChange={vi.fn()}
        role="instructor"
        canChangeScope={false}
      />,
    )
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
  })

  it('greys Private while hidden — the private × hidden mutual exclusion', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden
        onAudienceChange={vi.fn()}
        role="instructor"
      />,
    )
    expect(audienceRadio(/^Private/)).toBeDisabled()
    expect(audienceRadio(/^Public/)).toBeChecked()
  })

  it('marks a disabled option with the distinguishable grey, no caption', () => {
    render(
      <AccessLevelField
        item="collection"
        audience="public"
        hidden
        onAudienceChange={vi.fn()}
        role="instructor"
      />,
    )
    // The disabled label renders in the distinguishable grey — its styling
    // must differ from an enabled option's (#2028 review).
    const disabledLabel = screen.getByText('Private').closest('p')
    const enabledLabel = screen.getByText('Public').closest('p')
    expect(disabledLabel?.className).not.toBe(enabledLabel?.className)
    // The mutual exclusion greys without explaining — no reason caption.
    expect(screen.queryByText(/Hidden items/)).toBeNull()
  })

  it('reports the picked audience through onAudienceChange', async () => {
    const onAudienceChange = vi.fn()
    render(
      <AccessLevelField
        item="board"
        audience="public"
        hidden={false}
        onAudienceChange={onAudienceChange}
        role="admin"
      />,
    )
    await userEvent.click(audienceRadio(/^Private/))
    expect(onAudienceChange).toHaveBeenCalledWith('private')
  })
})

describe('AccessLevelField — restricted picks', () => {
  const restricted = (extra: Partial<Parameters<typeof AccessLevelField>[0]> = {}) => (
    <AccessLevelField
      item="collection"
      audience="restricted"
      hidden={false}
      onAudienceChange={vi.fn()}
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

  it('keeps the picks editable under a hidden restricted audience', () => {
    render(restricted({ hidden: true, selectedProgramIds: new Set([1]) }))
    // Hidden keeps the stored audience — including its picks — editable:
    // preparing a restricted audience while hidden is a real workflow (#2028).
    expect(screen.getByText('Program A').closest('[data-testid="program-chip"]')).not.toHaveClass(
      'Mui-disabled',
    )
    expect(screen.getByRole('radio', { name: /^Restricted/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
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

describe('AccessLevelField — conflictNotes (#2150 follow-up)', () => {
  const field = (extra: Partial<Parameters<typeof AccessLevelField>[0]> = {}) => (
    <AccessLevelField
      item="collection"
      audience="public"
      hidden={false}
      onAudienceChange={vi.fn()}
      role="admin"
      conflictNotes
      {...extra}
    />
  )

  const privateLabel = () => audienceRadio(/^Private/).closest('label')!

  it('keeps a conflicting Private selectable — the blocker shows as a note on selection', async () => {
    const onAudienceChange = vi.fn()
    render(field({ filed: true, onAudienceChange }))
    const radio = audienceRadio(/^Private/)
    expect(radio).toBeEnabled()
    expect(screen.queryByText(/remove it from the category/)).toBeNull()
    await userEvent.click(radio)
    expect(onAudienceChange).toHaveBeenCalledWith('private')
  })

  it('renders the hidden conflict note under the Private option when selected', () => {
    render(field({ audience: 'private', hidden: true }))
    expect(
      within(privateLabel()).getByText(/A Private collection can't be hidden/),
    ).toBeInTheDocument()
  })

  it('renders the holder conflict note under the Private option when selected', () => {
    render(field({ audience: 'private', holdsImages: true }))
    expect(
      within(privateLabel()).getByText(/move its images out first to make it Private/),
    ).toBeInTheDocument()
  })

  it('renders the filed conflict note under the Private option when selected', () => {
    render(field({ audience: 'private', filed: true }))
    expect(
      within(privateLabel()).getByText(
        'This collection is categorized — remove it from the category to make it Private.',
      ),
    ).toBeInTheDocument()
  })

  it('renders the unfile note under the Private option when selected', () => {
    render(field({ audience: 'private', filed: true, unfileOnPrivate: true }))
    expect(within(privateLabel()).getByText(/Personal Collections/)).toBeInTheDocument()
    // The unfile verb resolves the filed conflict — no blocker note with it.
    expect(screen.queryByText(/remove it from the category/)).toBeNull()
  })

  it('stacks both notes when a conflict and the unfile verb apply together', () => {
    render(field({ audience: 'private', hidden: true, filed: true, unfileOnPrivate: true }))
    expect(within(privateLabel()).getByText(/can't be hidden/)).toBeInTheDocument()
    expect(within(privateLabel()).getByText(/Personal Collections/)).toBeInTheDocument()
  })

  it('renders no notes for a clean Private selection', () => {
    render(field({ audience: 'private' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
