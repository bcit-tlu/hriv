import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import Box from '@mui/material/Box'
import type { ApiUser } from '../api'
import OwnershipTransferPicker from './OwnershipTransferPicker'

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
    last_access: '2026-08-30T14:00:00Z',
    metadata_extra: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

const DIRECTORY: ApiUser[] = [
  person(3, 'Ann Admin', 'admin'),
  person(5, 'Zed Instructor', 'instructor'),
  person(4, 'Stu Student', 'student'),
  person(6, 'Inactive Prof', 'instructor', false),
]

const meta = {
  title: 'Components/OwnershipTransferPicker',
  component: OwnershipTransferPicker,
  args: {
    collections: [
      { id: 7, name: 'Histology Set', type: 'sequence' },
      { id: 9, name: 'Gross Anatomy', type: 'synchronized' },
    ],
    excludeUserIds: [],
    value: null,
    onChange: fn(),
  },
  decorators: [
    (Story) => (
      // The picker renders inside delete/demotion dialogs (maxWidth="xs").
      <Box sx={{ width: 420, maxWidth: '100%', bgcolor: 'background.paper', p: 2 }}>
        <Story />
      </Box>
    ),
  ],
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch
    globalThis.fetch = async () =>
      new Response(JSON.stringify(parameters.directoryError ? { detail: 'boom' } : DIRECTORY), {
        status: parameters.directoryError ? 500 : 200,
      })
    return () => {
      globalThis.fetch = original
    }
  },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof OwnershipTransferPicker>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    // Only active admins/instructors qualify — the student and the inactive
    // instructor never appear as options.
    const combo = await canvas.findByRole('combobox', { name: /transfer ownership to/i })
    await waitFor(() => expect(combo).toBeVisible())
    await userEvent.click(combo)
    const options = await canvas.findAllByRole('option')
    const labels = options.map((o) => o.textContent ?? '')
    expect(labels.some((t) => t.includes('Ann Admin'))).toBe(true)
    expect(labels.some((t) => t.includes('Zed Instructor'))).toBe(true)
    expect(labels.some((t) => t.includes('Stu Student'))).toBe(false)
    expect(labels.some((t) => t.includes('Inactive Prof'))).toBe(false)
    await userEvent.click(options.find((o) => o.textContent?.includes('Zed Instructor'))!)
    await expect(args.onChange).toHaveBeenCalled()
  },
}

export const NoEligibleTargets: Story = {
  args: {
    // Everyone eligible is among the departing users.
    excludeUserIds: [3, 5],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const combo = await canvas.findByRole('combobox', { name: /transfer ownership to/i })
    await userEvent.click(combo)
    await expect(await canvas.findByText('No active admins or instructors available')).toBeVisible()
  },
}

export const DirectoryError: Story = {
  parameters: { directoryError: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(
      await canvas.findByText('Failed to load people. Close the dialog and try again.'),
    ).toBeVisible()
  },
}
