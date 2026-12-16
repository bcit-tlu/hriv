import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import ShowItemConfirmDialog from './ShowItemConfirmDialog'
import type { Group, Program } from '../types'

const PROGRAMS: Program[] = [
  {
    id: 1,
    name: 'Design',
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
]

const meta = {
  title: 'Components/ShowItemConfirmDialog',
  component: ShowItemConfirmDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The Show confirmation for collections and Boards (epic #1975 §4): unhiding names the audience it restores so a one-click show cannot quietly widen access. Categories and images stay one-click.',
      },
    },
  },
  args: {
    open: true,
    item: 'collection',
    visibility: 'public',
    onConfirm: () => {},
    onCancel: () => {},
  },
} satisfies Meta<typeof ShowItemConfirmDialog>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  parameters: {
    docs: {
      description: {
        story: 'A Public audience restores to "Students in all programs will see this."',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(
      await body.findByText('Students in all programs will see this.'),
    ).toBeInTheDocument()
  },
}

export const FiledCollection: Story = {
  args: {
    name: 'Architecture lab',
    domainsEnabled: true,
    categoryId: 1,
    programs: PROGRAMS,
    groups: GROUPS,
    categories: [
      {
        id: 1,
        label: 'Architecture',
        parentId: null,
        children: [],
        images: [],
        collections: [],
        programIds: [1],
        groupIds: [],
        sortOrder: 0,
        version: 1,
      },
    ],
    visibility: 'restricted',
    groupIds: [10],
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(
      await body.findByRole('dialog', { name: 'Show Course Collection?' }),
    ).toHaveTextContent('Design')
    await expect(body.getByText('Studio A')).toBeInTheDocument()
  },
}

export const RestrictedAudience: Story = {
  args: {
    item: 'board',
    visibility: 'restricted',
    programIds: [1],
    groupIds: [10],
    programs: PROGRAMS,
    groups: GROUPS,
  },
  parameters: {
    docs: {
      description: {
        story: 'A Restricted audience names the kept programs and groups the show restores.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByText('Design')).toBeInTheDocument()
    await expect(body.getByText('Studio A')).toBeInTheDocument()
  },
}
