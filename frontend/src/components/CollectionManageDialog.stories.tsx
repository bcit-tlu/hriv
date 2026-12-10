import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthContext, type AuthContextValue } from '../authContextValue'
import type { Collection, ImageItem } from '../types'
import CollectionManageDialog from './CollectionManageDialog'

const FIXED_AT = '2026-09-01T09:00:00Z'

function makeImage(id: number, name: string): ImageItem {
  return {
    id,
    name,
    thumb: '/hriv-splash2.jpg',
    tileSources: '/sample.dzi',
    active: true,
    sortOrder: id,
    version: 1,
  }
}

function makeCollection(
  images: ImageItem[],
  memberCount = images.length,
  type: Collection['type'] = 'sequence',
): Collection {
  return {
    id: 2,
    name: type === 'synchronized' ? 'Stain comparison' : 'Fracture healing timeline',
    description: null,
    type,
    visibility: 'private',
    hidden: false,
    owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' }],
    studentCurated: false,
    imageCount: memberCount,
    coverThumb: '/hriv-splash2.jpg',
    coverImageId: null,
    coverBlank: false,
    categoryId: null,
    sortOrder: 0,
    version: 1,
    createdAt: FIXED_AT,
    updatedAt: FIXED_AT,
    permissions: {
      canEdit: true,
      canDelete: true,
      canChangeScope: true,
      canTransfer: false,
      canHide: false,
    },
    images,
    programIds: [],
    groupIds: [],
    viewportState: {},
    memberCount,
  }
}

const MANY = makeCollection([
  makeImage(101, 'Skull — frontal'),
  makeImage(102, 'Skull — lateral'),
  makeImage(103, 'Skull — occipital'),
  makeImage(104, 'Mandible — left'),
  makeImage(105, 'Mandible — right'),
  makeImage(106, 'Maxilla — anterior'),
])

const meta = {
  title: 'Components/CollectionManageDialog',
  component: CollectionManageDialog,
  args: {
    open: true,
    onClose: fn(),
    collection: MANY,
    onSaveMembers: fn(async () => undefined),
    onAddImages: fn(),
    onImageRenewed: fn(),
    onError: fn(),
  },
  parameters: {
    layout: 'fullscreen',
    chromatic: { pauseAnimationAtEnd: true, delay: 300 },
  },
} satisfies Meta<typeof CollectionManageDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Member grid — filmstrip-size tiles with captions, a corner remove
    control each, and the "+" add-images action in the title. */
export const Basic: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByTestId('collection-manage')).toBeInTheDocument()
    await expect(body.getAllByTestId(/^manage-tile-/)).toHaveLength(6)
    await userEvent.click(body.getByTestId('collection-manage-add'))
    await expect(args.onAddImages).toHaveBeenCalled()
  },
}

/** Empty collection — the add affordance stays reachable. */
export const Empty: Story = {
  args: { collection: makeCollection([]) },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByTestId('manage-empty')).toBeInTheDocument()
    await expect(body.getByTestId('collection-manage-add')).toBeInTheDocument()
  },
}

/** A member count larger than the rendered list notes the members hidden
    by restriction (they can't be managed from here). */
export const RestrictedMembersHidden: Story = {
  name: 'Restricted members hidden',
  args: { collection: makeCollection(MANY.images, MANY.images.length + 2) },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByText(/2 restricted images not shown/)).toBeInTheDocument()
  },
}

/** Synchronized collection (#1614) — a narrower dialog with a position map
    mirroring the viewer's 2×2 grid; the odd fourth cell renders empty. */
export const Synchronized: Story = {
  args: {
    collection: makeCollection(
      [makeImage(201, 'H&E'), makeImage(202, 'Masson trichrome'), makeImage(203, 'PAS')],
      3,
      'synchronized',
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByTestId('manage-position-map')).toBeInTheDocument()
    await expect(body.getAllByTestId(/^manage-slot-/)).toHaveLength(4)
    await expect(body.getByText('Empty')).toBeInTheDocument()
  },
}

/** Hidden members: greyscale thumb plus the eye-off badge, in both the
    member grid and the synchronized position map. */
export const HiddenMembers: Story = {
  name: 'Hidden members',
  args: {
    collection: makeCollection(
      MANY.images.map((img) => (img.id === 102 ? { ...img, active: false } : img)),
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const tile = await body.findByTestId('manage-tile-102')
    await expect(within(tile).getByTestId('hidden-image-badge')).toBeInTheDocument()
  },
}

export const HiddenSynchronizedMember: Story = {
  name: 'Hidden synchronized member',
  args: {
    collection: makeCollection(
      [makeImage(201, 'H&E'), { ...makeImage(202, 'Masson trichrome'), active: false }],
      2,
      'synchronized',
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const slot = await body.findByTestId('manage-slot-2')
    await expect(within(slot).getByTestId('hidden-image-badge')).toBeInTheDocument()
  },
}

/** Instructors get the hide/show eye on each sequence tile (top-left,
    mirroring the remove control); on position slots it is a big eye centred
    in a dark overlay that appears on hover. */
const INSTRUCTOR = {
  currentUser: { id: 7, name: 'Ada Lovelace', role: 'instructor' },
  canEditContent: true,
} as AuthContextValue

const withInstructor: NonNullable<Story['decorators']> = [
  (Story) => (
    <AuthContext.Provider value={INSTRUCTOR}>
      <Story />
    </AuthContext.Provider>
  ),
]

export const InstructorHideControls: Story = {
  name: 'Instructor hide controls',
  decorators: withInstructor,
  args: {
    collection: makeCollection(
      MANY.images.map((img) => (img.id === 102 ? { ...img, active: false } : img)),
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(
      await body.findByRole('button', { name: 'Hide Skull — frontal' }),
    ).toBeInTheDocument()
    await expect(body.getByRole('button', { name: 'Show Skull — lateral' })).toBeInTheDocument()
  },
}

export const InstructorHideControlsSynchronized: Story = {
  name: 'Instructor hide controls (synchronized)',
  decorators: withInstructor,
  args: {
    collection: makeCollection(
      [makeImage(201, 'H&E'), { ...makeImage(202, 'Masson trichrome'), active: false }],
      2,
      'synchronized',
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const slot = await body.findByTestId('manage-slot-1')
    await expect(within(slot).getByRole('button', { name: 'Hide H&E' })).toBeInTheDocument()
    await expect(
      within(body.getByTestId('manage-slot-2')).getByTestId('hidden-image-badge'),
    ).toBeInTheDocument()
  },
}

export const SavedViewSlots: Story = {
  args: {
    markersEnabled: true,
    collection: makeCollection(
      [1, 2].map((id) => ({
        ...makeImage(101, 'Architectural study'),
        slot: {
          id: 500 + id,
          label: id === 1 ? 'Left study' : 'Right study',
          thumb: '/hriv-splash2.jpg',
          viewport_state: { x: id / 3, y: 0.4, zoom: 2 },
        },
      })),
    ),
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByTestId('manage-tile-501')).toBeVisible())
    await expect(body.getByTestId('manage-tile-502')).toBeVisible()
    await expect(body.getByRole('button', { name: 'Add from Board' })).toBeVisible()
  },
}
