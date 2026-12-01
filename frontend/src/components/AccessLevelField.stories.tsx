import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import AccessLevelField from './AccessLevelField'
import type { Group, Program } from '../types'

const PROGRAMS: Program[] = [
  {
    id: 1,
    name: 'Design',
    oidc_group: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    name: 'Engineering',
    oidc_group: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

const GROUPS: Group[] = [
  {
    id: 10,
    name: 'Studio A',
    description: null,
    createdByUserId: 7,
    memberIds: [],
    instructorIds: [7],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 11,
    name: 'Studio B',
    description: null,
    createdByUserId: 8,
    memberIds: [],
    instructorIds: [8],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
]

const meta = {
  title: 'Components/AccessLevelField',
  component: AccessLevelField,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          "The \"Visible to\" audience control (#1975 §10, #1982, reworked #2028): one radio group lists the audiences the caller may choose — Private / Restricted / Public — and Restricted reveals the program and group chips with the role's attach rules. The item's current audience always shows, disabled when the caller cannot choose it. Hidden is not an audience — it rides each dialog's header Hide/Show button; while set, the Private option greys (a private item can never be hidden). Callers map the picked audience to their own `visibility`/`status` fields.",
      },
    },
  },
  args: {
    item: 'collection',
    audience: 'public',
    hidden: false,
    role: 'instructor',
    accessLevelsEnabled: true,
    onAudienceChange: () => {},
  },
  argTypes: {
    item: { control: 'radio', options: ['collection', 'board', 'category'] },
    audience: { control: 'radio', options: ['private', 'restricted', 'public'] },
    role: { control: 'radio', options: ['admin', 'instructor', 'staff', 'student'] },
    hidden: { control: 'boolean' },
  },
} satisfies Meta<typeof AccessLevelField>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Private/ })).toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Restricted/ })).toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeChecked()
    await expect(canvas.queryByRole('radio', { name: /Hidden/ })).not.toBeInTheDocument()
  },
}

export const InstructorRestricted: Story = {
  name: 'Instructor — Restricted with picks',
  args: {
    audience: 'restricted',
    role: 'instructor',
    userId: 7,
    attachableProgramIds: [1],
    programs: PROGRAMS,
    groups: GROUPS,
    selectedProgramIds: new Set([1]),
    selectedGroupIds: new Set([10]),
  },
  parameters: {
    docs: {
      description: {
        story:
          "Restricted reveals the program and group chips: chips outside the instructor's programs and managed groups are disabled — Program 2 and Studio B cannot be added, but an existing selection can still be removed.",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chips = canvas.getAllByTestId('program-chip')
    await expect(chips[0]).not.toHaveClass('Mui-disabled')
    await expect(chips[1]).toHaveClass('Mui-disabled')
    const groupChips = canvas.getAllByTestId('group-chip')
    await expect(groupChips[1]).toHaveClass('Mui-disabled')
    await expect(
      canvas.getByText(/You can only restrict to programs you belong to/),
    ).toBeInTheDocument()
  },
}

export const HiddenKeepsPicks: Story = {
  name: 'Hidden over a Restricted audience — picks stay editable',
  args: {
    audience: 'restricted',
    hidden: true,
    role: 'instructor',
    userId: 7,
    programs: PROGRAMS,
    groups: GROUPS,
    selectedProgramIds: new Set([1, 2]),
    selectedGroupIds: new Set([10]),
  },
  parameters: {
    docs: {
      description: {
        story:
          'Hidden is not an audience and does not freeze anything: the stored audience stays selected and its picks stay editable, so a restricted audience can be prepared while the item is hidden. The Private option greys — the one unreachable combination (#2028).',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Restricted/ })).toBeChecked()
    await expect(canvas.getByRole('radio', { name: /Private/ })).toBeDisabled()
    for (const chip of canvas.getAllByTestId('program-chip')) {
      await expect(chip).not.toHaveClass('Mui-disabled')
    }
  },
}

export const StudentCollection: Story = {
  name: 'Student — Private and Public only',
  args: { role: 'student', audience: 'private' },
  parameters: {
    docs: {
      description: {
        story: 'Students and staff-role users are offered Private and Public only (#1975 §3).',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Private/ })).toBeChecked()
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeInTheDocument()
    await expect(canvas.queryByRole('radio', { name: /Hidden/ })).not.toBeInTheDocument()
    await expect(canvas.queryByRole('radio', { name: /Restricted/ })).not.toBeInTheDocument()
  },
}

export const CuratorFlagOff: Story = {
  name: 'Curator, access-levels flag off — no Private',
  args: { role: 'instructor', accessLevelsEnabled: false },
  parameters: {
    docs: {
      description: {
        story:
          'Curators are not offered Private on collections while `features.accessLevels` is off — a curator-created Private collection would be owner-visible only once the flag flips (#1981).',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radio', { name: /Private/ })).not.toBeInTheDocument()
  },
}

export const BoardItem: Story = {
  name: 'Board — all three audiences',
  args: { item: 'board', audience: 'private', hasCoOwners: true },
  parameters: {
    docs: {
      description: {
        story:
          'Boards get all three audiences; Private reads "only owners" when the item has co-owners.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /only owners/ })).toBeChecked()
  },
}

export const CategoryItem: Story = {
  name: 'Category — Restricted / Public',
  args: { item: 'category', audience: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'Categories have no owner, so no Private — the control offers Restricted and Public.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radio', { name: /Private/ })).not.toBeInTheDocument()
    await expect(canvas.queryByRole('radio', { name: /Hidden/ })).not.toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeChecked()
  },
}

export const FiledCollection: Story = {
  name: 'Filed collection — Private unavailable',
  args: {
    filed: true,
    audience: 'restricted',
    selectedProgramIds: new Set([1]),
    programs: PROGRAMS,
  },
  parameters: {
    docs: {
      description: {
        story:
          'A Private collection is never in Browse (epic #1975 §5): while the collection is filed, Private stays visible but disabled with the reason.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Private/ })).toBeDisabled()
    await expect(
      canvas.getByText(/remove it from the category to make it Private/),
    ).toBeInTheDocument()
  },
}

export const HiddenGreysPrivate: Story = {
  name: 'Hidden — Private greys without a reason caption',
  args: { hidden: true, audience: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'While the item is hidden the Private option greys — the mutual exclusion that keeps private × hidden unreachable, without auto-flipping a stored field and without a reason caption (#2028).',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Private/ })).toBeDisabled()
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeChecked()
  },
}

export const NotOwner: Story = {
  name: 'Not an owner — audience options disabled',
  args: { canChangeScope: false, audience: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'Without `can_change_scope` the audience options disable and the control explains only an owner can change who the item is visible to. Showing and hiding are unaffected — they ride the header button under hide authority.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeDisabled()
    await expect(canvas.getByRole('radio', { name: /Restricted/ })).toBeDisabled()
    await expect(canvas.getByText(/Only an owner can change/)).toBeInTheDocument()
  },
}
