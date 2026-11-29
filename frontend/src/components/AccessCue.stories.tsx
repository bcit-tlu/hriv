import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import Stack from '@mui/material/Stack'
import Chip from '@mui/material/Chip'
import AccessCue from './AccessCue'

const meta = {
  title: 'Components/AccessCue',
  component: AccessCue,
  parameters: {
    layout: 'centered',
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
    docs: {
      description: {
        component:
          'The unified access cue (#1975, #1979): one component renders the four-level access model on tiles, tables and pickers. Private = grey lock, Hidden = grey eye-off, Restricted = nothing when program/group chips render beside it (group-palette fallback otherwise), Public = nothing — no chip means the item has no restriction of its own. Students see cues only on items they own.',
      },
    },
  },
  args: { variant: 'chip', visibility: 'private' },
  argTypes: {
    variant: { control: 'radio', options: ['chip', 'icon'] },
    visibility: { control: 'radio', options: ['private', 'restricted', 'public'] },
    hidden: { control: 'boolean' },
    hasScopeChips: { control: 'boolean' },
    owned: { control: 'boolean' },
    iconSize: { control: { type: 'number', min: 10, max: 32 } },
  },
} satisfies Meta<typeof AccessCue>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByTestId('access-cue')).toHaveTextContent('Private')
  },
}

export const Hidden: Story = {
  args: { visibility: 'public', hidden: true },
  parameters: {
    docs: {
      description: {
        story:
          'A public item a curator hid: the stored audience stays `public` but the derived level is `hidden` — grey eye-off cue.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByTestId('access-cue')).toHaveTextContent('Hidden')
  },
}

export const Restricted: Story = {
  args: { visibility: 'restricted' },
  parameters: {
    docs: {
      description: {
        story:
          'Fallback cue for a Restricted item whose scope chips are absent (unscoped legacy row). When `hasScopeChips` is set the cue renders nothing — the program/group chips carry the restriction.',
      },
    },
  },
}

export const RestrictedWithScopeChips: Story = {
  name: 'Restricted + scope chips (no cue)',
  args: { visibility: 'restricted', hasScopeChips: true },
  render: (args) => (
    <Stack direction="row" spacing={0.5} alignItems="center">
      <AccessCue {...args} />
      <Chip size="small" color="primary" label="Radiography" />
      <Chip size="small" color="secondary" label="Cohort 2" />
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByTestId('access-cue')).not.toBeInTheDocument()
  },
}

export const Public: Story = {
  args: { visibility: 'public' },
  parameters: {
    docs: {
      description: {
        story:
          'Public renders nothing — the same "no chip means no restriction" rule category tiles already follow.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByTestId('access-cue')).not.toBeInTheDocument()
  },
}

export const IconVariant: Story = {
  name: 'Icon variant (compact)',
  args: { variant: 'icon', visibility: 'private' },
  parameters: {
    docs: {
      description: {
        story:
          'Compact form for dense lists (table rows, Board picker rows): an icon with a tooltip and an accessible name — a `role="img"` span per the informational-icon convention.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByLabelText('Private')).toBeInTheDocument()
  },
}

export const IconLevels: Story = {
  name: 'Icon variant — all levels',
  parameters: { controls: { disable: true } },
  render: () => (
    <Stack direction="row" spacing={2} alignItems="center">
      <AccessCue variant="icon" visibility="private" />
      <AccessCue variant="icon" visibility="public" hidden />
      <AccessCue variant="icon" visibility="restricted" />
      <AccessCue variant="icon" visibility="public" />
    </Stack>
  ),
}

export const StudentRule: Story = {
  name: 'Student — owns the item',
  args: { variant: 'chip', visibility: 'private', viewer: { role: 'student' }, owned: true },
  parameters: {
    docs: {
      description: {
        story:
          'Students see cues only on items they own: the lock shows on their own Private item.',
      },
    },
  },
}

export const StudentNotOwner: Story = {
  name: 'Student — not an owner (no cue)',
  args: { variant: 'chip', visibility: 'private', viewer: { role: 'student' }, owned: false },
  parameters: {
    docs: {
      description: {
        story: 'The same Private item renders no cue for a student who does not own it.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByTestId('access-cue')).not.toBeInTheDocument()
  },
}
