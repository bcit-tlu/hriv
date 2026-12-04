import type { Meta, StoryObj } from '@storybook/react-vite'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { within, expect } from 'storybook/test'
import UserName, { OwnerNames } from './UserName'

const meta = {
  title: 'Components/UserName',
  component: UserName,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Renders a person\'s name, prefixed with the marble-disc student badge when their role is `student`. `OwnerNames` joins a `CollectionOwner[]` the same way — user owners get per-name badges, program owners get a "(program)" suffix.',
      },
    },
  },
  args: { name: 'Mira Patel', role: 'student' },
} satisfies Meta<typeof UserName>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const badge = canvas.getByRole('img', { name: 'Student' })
    // A real space separates the disc from the name so accessible labels
    // read "Student <name>" — the name text sits two siblings over.
    await expect(badge.nextSibling?.nextSibling?.textContent).toBe('Mira Patel')
  },
}

export const Staff: Story = {
  args: { name: 'Ada Lovelace', role: 'instructor' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('img', { name: 'Student' })).not.toBeInTheDocument()
    await expect(canvas.getByText('Ada Lovelace')).toBeInTheDocument()
  },
}

/** Mixed owner list — only the student gets the disc; programs read "… (program)". */
export const OwnerList: Story = {
  parameters: {
    controls: { disable: true },
  },
  render: () => (
    <Stack spacing={1}>
      <Typography variant="body2">
        Managed by{' '}
        <OwnerNames
          owners={[
            { kind: 'user', userId: 1, name: 'Ada Lovelace', role: 'instructor' },
            { kind: 'user', userId: 2, name: 'Sam Student', role: 'student' },
            { kind: 'program', programId: 3, name: 'Radiography' },
          ]}
        />
      </Typography>
      <Box sx={{ typography: 'caption', color: 'text.secondary' }}>
        Larger: <UserName name="Mira Patel" role="student" badgeSize={16} />
      </Box>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getAllByRole('img', { name: 'Student' })).toHaveLength(2)
    await expect(canvas.getByText(/Radiography \(program\)/)).toBeInTheDocument()
  },
}
