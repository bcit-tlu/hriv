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
          'The unified "Visible to" control (#1975 §10, #1982): one radio group lists the access levels the caller may choose — Private / Hidden / Restricted / Public — and Restricted reveals the program and group chips with the role\'s attach rules. The item\'s current level always shows, disabled when the caller cannot choose it. Callers map the picked level to their own `visibility`/`hidden`/`status` fields.',
      },
    },
  },
  args: {
    item: 'collection',
    audience: 'public',
    hidden: false,
    role: 'instructor',
    accessLevelsEnabled: true,
    onLevelChange: () => {},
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
    await expect(canvas.getByRole('radio', { name: /Hidden/ })).toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Restricted/ })).toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeChecked()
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
  name: 'Hidden over a Restricted audience — picks greyed, kept',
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
          'Hidden keeps the audience: the program and group picks grey out without clearing, and showing the item restores them. The Restricted option stays enabled — picking it is a pure show.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Hidden/ })).toBeChecked()
    for (const chip of canvas.getAllByTestId('program-chip')) {
      await expect(chip).toHaveClass('Mui-disabled')
    }
    await expect(canvas.getByRole('radio', { name: /Restricted/ })).toBeEnabled()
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
  name: 'Board — all four levels',
  args: { item: 'board', audience: 'private', hasCoOwners: true },
  parameters: {
    docs: {
      description: {
        story:
          'Boards get all four levels; Private reads "only owners" when the item has co-owners.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /only owners/ })).toBeChecked()
  },
}

export const CategoryItem: Story = {
  name: 'Category — Hidden / Restricted / Public',
  args: { item: 'category', audience: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'Categories have no owner, so no Private — the control offers Hidden, Restricted and Public.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radio', { name: /Private/ })).not.toBeInTheDocument()
    await expect(canvas.getByRole('radio', { name: /Hidden/ })).toBeInTheDocument()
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

export const CuratorHiddenLocked: Story = {
  name: 'Owner without hide authority — Hidden locked',
  args: {
    role: 'student',
    hidden: true,
    audience: 'public',
    canHide: false,
    canChangeScope: false,
  },
  parameters: {
    docs: {
      description: {
        story:
          "A curator's hide overrides a non-curator owner (epic #1975 §4): the item's Hidden level is always shown, disabled, and says why.",
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const hiddenRadio = canvas.getByRole('radio', { name: /Hidden/ })
    await expect(hiddenRadio).toBeChecked()
    await expect(hiddenRadio).toBeDisabled()
    await expect(canvas.getByText(/only admins and instructors can show it/)).toBeInTheDocument()
  },
}

export const NotOwner: Story = {
  name: 'Not an owner — audience options disabled',
  args: { canChangeScope: false, audience: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'Without `can_change_scope` the audience options disable and the control explains only an owner can change who the item is visible to. Hidden stays clickable when the caller has hide authority — showing and hiding ride `hidden` alone.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('radio', { name: /Public/ })).toBeDisabled()
    await expect(canvas.getByRole('radio', { name: /Hidden/ })).toBeEnabled()
    await expect(canvas.getByText(/Only an owner can change/)).toBeInTheDocument()
  },
}
