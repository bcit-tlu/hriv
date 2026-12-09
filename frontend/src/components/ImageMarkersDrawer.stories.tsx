import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within, waitFor } from 'storybook/test'
import Box from '@mui/material/Box'
import { AuthContext, type AuthContextValue } from '../authContextValue'
import type { ApiBoard, ApiMarker, Collection, ImageItem } from '../types'
import ImageViewer from './ImageViewer'
import SequenceCollectionViewer from './SequenceCollectionViewer'
import SynchronizedCollectionViewer from './SynchronizedCollectionViewer'
import { ImageMarkersList } from './ImageMarkersDrawer'
import { useMarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'
import { BOARD_FIXTURE, MARKER_FIXTURE } from './markerFixtures'
import { BOARDS_FIXTURES } from './boardsFixtures'

const classmateBoard: ApiBoard = {
  ...BOARDS_FIXTURES[2],
  id: 4,
  name: 'Classmate picks',
  owners: [{ user_id: 42, program_id: null, name: 'Sam', role: 'student' }],
}
const items: ApiMarker[] = [
  MARKER_FIXTURE,
  { ...MARKER_FIXTURE, id: 8, title: 'Stone columns', x: 0.7, y: 0.5, favourite: false },
  {
    ...MARKER_FIXTURE,
    id: 9,
    title: 'Instructor example',
    x: 0.65,
    y: 0.7,
    board_ids: [2],
    source: 'instructor',
    permissions: { can_edit: false, can_delete: false },
  },
  {
    ...MARKER_FIXTURE,
    id: 10,
    title: 'Public inspiration',
    x: 0.4,
    y: 0.6,
    board_ids: [4],
    source: 'public',
    permissions: { can_edit: false, can_delete: false },
  },
]
const tileSource = { type: 'image', url: '/hriv-splash2.jpg', width: 1024, height: 1024 }
const auth: AuthContextValue = {
  currentUser: {
    id: 9,
    name: 'Alex',
    email: 'alex@example.com',
    role: 'student',
    active: true,
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
  },
  users: [],
  loading: false,
  login: async () => {},
  logout: () => {},
  addUser: () => {},
  deleteUser: () => {},
  refreshUsers: () => {},
  refreshCurrentUser: async () => {},
  canManageUsers: false,
  canEditContent: false,
  canViewPeople: false,
  oidcError: null,
  clearOidcError: () => {},
}
const images: ImageItem[] = [42, 43].map((id) => ({
  id,
  name: `Architecture ${id}`,
  tileSources: '/marker-image.json',
  thumb: '/hriv-splash2.jpg',
  active: true,
  sortOrder: id,
  version: 1,
}))
const collection: Collection = {
  id: 1,
  name: 'Architecture study',
  description: null,
  type: 'sequence',
  visibility: 'private',
  hidden: false,
  owners: [],
  studentCurated: true,
  imageCount: 2,
  coverThumb: null,
  coverImageId: null,
  coverBlank: false,
  version: 1,
  categoryId: null,
  sortOrder: 0,
  programIds: [],
  groupIds: [],
  createdAt: MARKER_FIXTURE.created_at,
  updatedAt: MARKER_FIXTURE.updated_at,
  permissions: {
    canEdit: false,
    canDelete: false,
    canChangeScope: false,
    canTransfer: false,
    canHide: false,
  },
  images,
  viewportState: {},
  memberCount: 2,
}
/** The legacy drawer's embedded list at the full-page presenter scale —
 *  Storybook can't drive OSD fullscreen, so this mounts the shared list
 *  with `fullPage` directly (operator ruling 2026-12-09). */
function EmbeddedFullPageList() {
  const prefs = useMarkerVisibilityPrefs(9)
  return (
    <Box sx={{ width: 320, height: 620, border: 1, borderColor: 'divider' }}>
      <ImageMarkersList
        fullPage
        open
        drawerId="fullpage-list"
        items={items}
        boards={[BOARD_FIXTURE, BOARDS_FIXTURES[2], classmateBoard]}
        currentUser={auth.currentUser}
        prefs={prefs}
        onSelect={() => {}}
        onEdit={() => {}}
      />
    </Box>
  )
}
function DrawerViewer({
  kind = 'image',
}: {
  kind?: 'image' | 'sequence' | 'synchronized' | 'fullpage'
  state?: 'ready' | 'empty' | 'error'
}) {
  const [itemId, setItemId] = useState<number | null>(42)
  return (
    <AuthContext.Provider value={auth}>
      <Box sx={{ p: 2, height: 700, maxWidth: 1200 }}>
        {kind === 'fullpage' ? (
          <EmbeddedFullPageList />
        ) : kind === 'image' ? (
          <ImageViewer
            imageId={42}
            markersEnabled
            height={620}
            tileSources={tileSource}
            onOpenBoard={() => {}}
          />
        ) : kind === 'sequence' ? (
          <SequenceCollectionViewer
            collection={collection}
            itemId={itemId}
            onSelectItem={setItemId}
            onOpenImage={() => {}}
            onImageRenewed={() => {}}
            onError={() => {}}
            markersEnabled
          />
        ) : (
          <SynchronizedCollectionViewer
            collection={{ ...collection, type: 'synchronized' }}
            onSaveViewport={async () => {}}
            onOpenImage={() => {}}
            onImageRenewed={() => {}}
            onError={() => {}}
            markersEnabled
          />
        )}
      </Box>
    </AuthContext.Provider>
  )
}
const meta = {
  title: 'Components/ImageMarkersDrawer',
  component: DrawerViewer,
  parameters: { layout: 'fullscreen' },
  beforeEach: ({ args }) => {
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, window.location.href).pathname
      const image = path.match(/^\/api\/images\/(\d+)\/markers$/)
      if (image && args.state === 'empty') return Response.json([])
      if (image && args.state === 'error')
        return Response.json({ detail: 'Unable to load Markers.' }, { status: 503 })
      if (image)
        return Response.json(
          items.map((item) => ({
            ...item,
            image_id: Number(image[1]),
            id: Number(image[1]) === 42 ? item.id : item.id + 100,
          })),
        )
      if (path === '/api/boards/1') return Response.json(BOARD_FIXTURE)
      if (path === '/api/boards')
        return Response.json([BOARD_FIXTURE, BOARDS_FIXTURES[2], classmateBoard])
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  },
} satisfies Meta<typeof DrawerViewer>
export default meta
type Story = StoryObj<typeof meta>
export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = await canvas.findByRole('button', { name: 'Open viewer panel' })
    await userEvent.click(trigger)
    await expect(await canvas.findByRole('complementary')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Public Markers' })).not.toBeInTheDocument()
    await expect(canvasElement.querySelector('[data-marker-id="10"]')).toBeEmptyDOMElement()
    const drawer = within(canvas.getByRole('complementary'))
    await expect(drawer.queryByRole('heading', { name: /^Markers \(/ })).not.toBeInTheDocument()
    await expect(drawer.getByRole('heading', { name: 'Architecture inspiration' })).toHaveClass(
      'MuiTypography-body2',
    )
    await expect(
      drawer.getByRole('button', { name: 'Open Board: Architecture inspiration' }),
    ).toBeVisible()
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration markers' }))
    await expect(
      drawer.getByRole('button', { name: 'Architecture inspiration labels' }),
    ).toBeDisabled()
    await userEvent.hover(
      drawer.getByRole('button', { name: 'View Marker: Rose window (marker hidden)' }),
    )
    const row = drawer.getByRole('button', { name: 'View Marker: Rose window (marker hidden)' })
    await waitFor(
      () => {
        const bounds = row.getBoundingClientRect()
        const rowBounds = row.closest('li')!.getBoundingClientRect()
        expect(bounds.left).toBe(rowBounds.left)
        expect(bounds.right).toBe(rowBounds.right)
      },
      { timeout: 5000 },
    )
    await expect(row.querySelector('button')).toBeNull()
    await expect(canvasElement.querySelector('[data-marker-id="7"]')).toBeEmptyDOMElement()
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration markers' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration labels' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration labels' }))
    await waitFor(() =>
      expect(canvasElement.ownerDocument.querySelector('.MuiModal-root')).toBeNull(),
    )
    const sharedToggle = drawer.getByRole('button', { name: 'Public & Shared' })
    await expect(sharedToggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(sharedToggle)
    await expect(drawer.getByRole('region', { name: 'Classmate picks' })).toBeVisible()
    await expect(
      drawer.getByRole('button', { name: 'View Marker: Public inspiration (marker hidden)' }),
    ).toBeVisible()
  },
}
export const LabelOnly: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Rose window options' }))
    await userEvent.click(canvas.getByRole('menuitemcheckbox', { name: 'Rose window marker' }))
    await userEvent.click(
      canvas.getByRole('button', {
        name: 'Rose window options, visibility differs from its Board',
      }),
    )
    // The row menu carries only the marker toggle — labels are a per-Board
    // preference (#2067), not a per-Marker choice.
    await expect(
      within(canvasElement.ownerDocument.body).getByRole('menuitemcheckbox', {
        name: 'Rose window marker',
      }),
    ).toHaveAttribute('aria-checked', 'false')
    await expect(
      within(canvasElement.ownerDocument.body).queryByRole('menuitemcheckbox', {
        name: /labels/,
      }),
    ).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect(
      canvas.getAllByRole('button', { name: 'View Marker: Rose window (marker hidden)' }),
    ).toHaveLength(1)
    const drawer = within(canvas.getByRole('complementary'))
    await expect(
      drawer.getByRole('button', { name: 'Architecture inspiration markers' }),
    ).toHaveAttribute('aria-pressed', 'mixed')
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration markers' }))
    await expect(
      drawer.getByRole('button', { name: 'Architecture inspiration markers' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Escape}')
  },
}
export const TieredBoards: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await expect(canvas.queryByRole('button', { name: 'Public Markers' })).not.toBeInTheDocument()
    // Named — the sequence viewer's info drawer is a complementary too.
    const drawer = within(canvas.getByRole('complementary', { name: 'Viewer panel' }))
    await expect(
      drawer.getByRole('button', { name: 'View Marker: Instructor example' }),
    ).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Public & Shared' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await expect(
      drawer.queryByRole('button', { name: /View Marker: Public inspiration/ }),
    ).not.toBeInTheDocument()
    await expect(canvasElement.querySelector('[data-marker-id="10"]')).toBeEmptyDOMElement()
  },
}
export const Sequence: Story = { args: { kind: 'sequence' }, play: TieredBoards.play }
/** Dark mode: the primary-on-grey group headings fell under AA — this
 *  variant runs the same play (and its axe check) under the dark theme
 *  (#2064). */
export const TieredBoardsDark: Story = {
  globals: { theme: 'dark' },
  play: TieredBoards.play,
}
export const Persistent: Story = {
  args: { kind: 'sequence' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    // Open state persists — the panel survives member steps until the user
    // intentionally closes it, matching the other viewer drawers.
    await userEvent.click(canvas.getByRole('button', { name: 'Go to Architecture 43' }))
    await expect(await canvas.findByRole('complementary', { name: 'Viewer panel' })).toBeVisible()
    // The riding toggle closes it…
    await userEvent.click(canvas.getByRole('button', { name: 'Close viewer panel' }))
    await waitFor(() =>
      expect(canvas.queryByRole('complementary', { name: 'Viewer panel' })).not.toBeInTheDocument(),
    )
    // …and closed persists too — the next member remounts it closed.
    await userEvent.click(canvas.getByRole('button', { name: 'Go to Architecture 42' }))
    await expect(
      canvas.queryByRole('complementary', { name: 'Viewer panel' }),
    ).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Open viewer panel' })).toBeVisible()
  },
}
export const Permanent: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await userEvent.click(canvasElement.querySelector<HTMLElement>('.openseadragon-canvas')!)
    await userEvent.keyboard('{Escape}')
    await expect(canvas.getByRole('button', { name: 'Close viewer panel' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Close viewer panel' }))
    await waitFor(() => expect(canvas.queryByRole('complementary')).not.toBeInTheDocument())
  },
}
export const FullPage: Story = {
  args: { kind: 'fullpage' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Rose window')).toHaveClass('MuiTypography-body1')
    await expect(canvas.getByRole('heading', { name: 'Architecture inspiration' })).toHaveClass(
      'MuiTypography-subtitle1',
    )
  },
}
/** Same presenter scale under the dark theme — exercises the dark
 *  `drawerHeadingColor` token in axe (#2064). */
export const FullPageDark: Story = {
  args: { kind: 'fullpage' },
  globals: { theme: 'dark' },
  play: FullPage.play,
}
export const Closed: Story = {}
export const OptionsMenu: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Rose window options' }))
    await waitFor(() =>
      expect(
        within(canvasElement.ownerDocument.body).getByRole('menuitem', { name: 'Edit' }),
      ).toBeVisible(),
    )
    const tool = canvasElement.querySelector<HTMLElement>('[title="Add Marker"]')
    await expect(
      within(canvas.getByRole('menuitemcheckbox', { name: 'Rose window marker' })).getByTestId(
        'VisibilityIcon',
      ),
    ).toBeVisible()
    await expect(tool).toBeVisible()
    const drawer = canvas.getByRole('complementary', { hidden: true }).getBoundingClientRect()
    const toolbar = tool!.getBoundingClientRect()
    await expect(drawer.left).toBeGreaterThanOrEqual(toolbar.right)
  },
}
/** Hiding one row through its ⋮ menu flags it individual — while its Board
 *  group is mixed the ⋮ carries a red "visibility differs" dot (#2068). */
export const IndividualVisibility: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const doc = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Stone columns options' }))
    await userEvent.click(
      await doc.findByRole('menuitemcheckbox', { name: 'Stone columns marker' }),
    )
    await expect(
      canvas.getByRole('button', {
        name: 'Stone columns options, visibility differs from its Board',
      }),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Rose window options' })).toBeVisible()
  },
}
/** Starred rows carry a filled-star badge; the Favourites chip filters the
 *  canvas pins and the list to starred Markers only (#2067). */
export const StarredOnly: Story = {
  parameters: {
    // The play rests with the chip active so both modes snapshot the grey
    // Favourites-active fill with its marker-blue star (#2068).
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    const toggle = await canvas.findByRole('button', { name: 'Favourites' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(
      canvas.queryByRole('button', { name: /View Marker: Stone columns/ }),
    ).not.toBeInTheDocument()
    // Filtered-out markers leave the canvas entirely — no anchor is rendered.
    await expect(canvasElement.querySelector('[data-marker-id="8"]')).toBeNull()
    const drawer = within(canvas.getByRole('complementary'))
    await expect(drawer.getByRole('button', { name: 'View Marker: Rose window' })).toBeVisible()
    await userEvent.click(toggle)
    await expect(drawer.getByRole('button', { name: 'View Marker: Stone columns' })).toBeVisible()
    // Rest in the active state — the Chromatic modes snapshot the
    // Favourites-active chip in light and dark (#2068).
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  },
}
export const Empty: Story = {
  args: { state: 'empty' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    await expect(await canvas.findByText(/No Markers on this image/)).toBeVisible()
  },
}
export const LoadError: Story = {
  args: { state: 'error' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('alert')
    await userEvent.click(canvas.getByRole('button', { name: 'Open viewer panel' }))
    await expect(within(canvas.getByRole('complementary')).getByRole('alert')).toBeVisible()
  },
}
export const Synchronized: Story = {
  args: { kind: 'synchronized' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const triggers = await canvas.findAllByRole('button', { name: 'Markers (4)' })
    await userEvent.click(triggers[0])
    await expect(await canvas.findByRole('complementary', { name: /Markers/ })).toBeVisible()
    const drawer = within(canvas.getByRole('complementary'))
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration markers' }))
    await expect(canvasElement.querySelector('[data-marker-id="7"]')).toBeEmptyDOMElement()
    await expect(canvasElement.querySelector('[data-marker-id="107"]')).not.toBeEmptyDOMElement()
  },
}
