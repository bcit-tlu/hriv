import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Category, CollectionSummary } from '../types'
import MoveOriginalsDialog from './MoveOriginalsDialog'

const category: Category = {
  id: 1,
  label: 'Histology',
  parentId: null,
  children: [],
  collections: [],
  images: [],
  groupIds: [],
  programIds: [],
  sortOrder: 0,
  version: 1,
}
const lab: CollectionSummary = {
  id: 10,
  name: 'Lab slides',
  description: null,
  categoryId: 1,
  type: 'sequence',
  visibility: 'public',
  hidden: false,
  studentCurated: false,
  imageCount: 2,
  coverThumb: null,
  coverBlank: false,
  coverImageId: null,
  owners: [{ kind: 'program', programId: 1, name: 'Radiography' }],
  programIds: [],
  groupIds: [],
  version: 1,
  sortOrder: 0,
  createdAt: '2026-09-01T09:00:00Z',
  updatedAt: '2026-09-01T09:00:00Z',
  permissions: {
    canEdit: true,
    canDelete: true,
    canHide: true,
    canTransfer: false,
    canChangeScope: true,
  },
}
const exam = { ...lab, id: 11, name: 'Practical exam', hidden: true }
const heart = { id: 20, name: 'Heart muscle', categoryId: 2 }
const liver = { id: 21, name: 'Liver tissue', categoryId: 2 }
const meta = {
  title: 'Components/MoveOriginalsDialog',
  component: MoveOriginalsDialog,
  args: {
    categories: [category, { ...category, id: 2, label: 'Archive' }],
    rows: [
      { image: heart, destinations: [lab] },
      { image: liver, destinations: [lab] },
    ],
    onCancel: fn(),
    onMove: fn(async () => undefined),
  },
  parameters: { layout: 'fullscreen', chromatic: { pauseAnimationAtEnd: true, delay: 300 } },
} satisfies Meta<typeof MoveOriginalsDialog>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {}

export const StudentCoOwner: Story = {
  args: {
    categories: [category, { ...category, id: 2, label: 'Archive', programIds: [1] }],
    programs: [{ id: 1, name: 'Radiography' }],
    rows: [
      {
        image: heart,
        destinations: [
          {
            ...lab,
            visibility: 'restricted',
            programIds: [1],
            owners: [...lab.owners, { kind: 'user', userId: 7, name: 'Maya', role: 'student' }],
          },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    await expect(dialog).toHaveTextContent(/Student co-owner Maya:\s*Unrestricted/)
    await expect(within(dialog).queryByTitle(/^Program:/)).toBeNull()
  },
}

const architecture = {
  ...category,
  label: 'Architecture',
  programIds: [1],
  children: [{ ...category, id: 2, parentId: 1, label: 'American' }],
}
const workingSet = { ...lab, name: 'Faculty Working Set' }

export const HiddenDestination: Story = {
  args: {
    categories: [architecture],
    programs: [{ id: 1, name: 'Architecture' }],
    rows: [{ image: heart, destinations: [{ ...workingSet, hidden: true }] }],
  },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    const source = within(dialog).getByRole('group', { name: 'Source' })
    const destination = within(dialog).getByRole('group', { name: 'Destination' })
    await expect(source).toHaveTextContent('Architecture / American')
    await expect(destination).toHaveTextContent('Architecture / Faculty Working Set')
    await expect(destination).toHaveTextContent('Hidden')
    await expect(within(dialog).queryByTitle(/^Program:/)).toBeNull()
    await expect(dialog).not.toHaveTextContent(/restricted/i)
  },
}

export const AudienceChange: Story = {
  args: {
    categories: [
      {
        ...architecture,
        programIds: [],
        children: [{ ...architecture.children[0], programIds: [1], groupIds: [2] }],
      },
    ],
    programs: [{ id: 1, name: 'Architecture' }],
    groups: [{ id: 2, name: 'Studio A' }],
    rows: [{ image: heart, destinations: [workingSet] }],
  },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    const source = within(dialog).getByRole('group', { name: 'Source' })
    await expect(
      within(source).getByTitle('Program: Architecture (assigned directly)'),
    ).toHaveTextContent('Architecture')
    await expect(within(source).getByText('and')).toBeInTheDocument()
    await expect(
      within(source).getByTitle('Group: Studio A (assigned directly)'),
    ).toHaveTextContent('Studio A')
    await expect(within(dialog).getByRole('group', { name: 'Destination' })).toHaveTextContent(
      'Unrestricted',
    )
  },
}

export const HiddenAndRestricted: Story = {
  args: {
    categories: [
      {
        ...architecture,
        programIds: [],
        children: [{ ...architecture.children[0], programIds: [1] }],
      },
    ],
    programs: [
      { id: 1, name: 'Digital Design' },
      { id: 2, name: 'Photography' },
    ],
    rows: [
      {
        image: heart,
        destinations: [
          { ...workingSet, visibility: 'restricted', programIds: [1, 2], hidden: true },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    const source = within(dialog).getByRole('group', { name: 'Source' })
    const destination = within(dialog).getByRole('group', { name: 'Destination' })
    await expect(
      within(source).getByTitle('Program: Digital Design (assigned directly)'),
    ).toBeInTheDocument()
    await expect(destination).toHaveTextContent('Hidden')
    await expect(within(destination).getByText('Digital Design')).toBeInTheDocument()
    await expect(within(destination).getByText('or')).toBeInTheDocument()
    await expect(within(destination).getByText('Photography')).toBeInTheDocument()
    await expect(dialog).toHaveAccessibleName('Move 1 original here?')
    await expect(within(dialog).queryByText('1 original')).toBeNull()
    const arrow = within(dialog).getByTestId('ArrowDownwardIcon').getBoundingClientRect()
    await expect(arrow.top).toBeGreaterThan(source.getBoundingClientRect().bottom)
    await expect(arrow.bottom).toBeLessThan(destination.getBoundingClientRect().top)
  },
}

export const MixedRestrictions: Story = {
  args: {
    categories: [
      { ...category, label: 'Design', programIds: [1] },
      {
        ...category,
        id: 3,
        label: 'Architecture',
        groupIds: [2],
        children: [{ ...category, id: 2, parentId: 3, label: 'American', programIds: [2] }],
      },
    ],
    programs: [
      { id: 1, name: 'Digital Design' },
      { id: 2, name: 'Architecture' },
    ],
    groups: [
      { id: 1, name: 'Studio A' },
      { id: 2, name: 'Studio B' },
    ],
    rows: [
      { image: heart, destinations: [{ ...workingSet, visibility: 'restricted', groupIds: [1] }] },
    ],
  },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    const source = within(within(dialog).getByRole('group', { name: 'Source' }))
    const destination = within(within(dialog).getByRole('group', { name: 'Destination' }))
    const fill = (chip: HTMLElement) => getComputedStyle(chip).backgroundColor
    const program = fill(source.getByTitle('Program: Architecture (assigned directly)'))
    const group = fill(destination.getByTitle('Group: Studio A (assigned directly)'))
    await expect(program).not.toEqual(group)
    await expect(fill(source.getByTitle('Group: Studio B (inherited)'))).not.toEqual(group)
    await expect(fill(destination.getByTitle('Program: Digital Design (inherited)'))).not.toEqual(
      program,
    )
  },
}

export const CategoryCleanup: Story = {
  args: {
    categoryTotal: 5,
    rows: [
      { image: heart, destinations: [lab] },
      { image: liver, destinations: [lab, exam] },
      { image: { id: 22, name: 'Cartilage', categoryId: 2 }, destinations: [] },
    ],
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const pick = await page.findByRole('combobox', { name: 'Destination for Liver tissue' })
    await expect(page.getByRole('dialog')).toHaveAccessibleName('Move 1 linked image?')
    await expect(pick).toHaveValue('0')
    await userEvent.selectOptions(pick, '11')
    await expect(page.getByRole('dialog')).toHaveAccessibleName('Move 2 linked images?')
    await expect(page.getByRole('button', { name: 'Move 2 originals' })).toBeEnabled()
    const examHome = page.getAllByRole('group', { name: 'Destination' })[1]
    await waitFor(() => expect(within(examHome).getByText('Hidden')).toBeVisible())
    await expect(examHome).toHaveTextContent('Histology / Practical exam')
  },
}

export const MoveFailed: Story = {
  args: {
    onMove: fn(async () => {
      throw new Error('Move failed')
    }),
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(await page.findByRole('button', { name: 'Move 2 originals' }))
    await waitFor(() => expect(page.getByText(/Could not move the originals/)).toBeVisible())
  },
}
