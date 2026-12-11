import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import Box from '@mui/material/Box'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Link from '@mui/material/Link'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import CloseIcon from '@mui/icons-material/Close'
import ShareIcon from '@mui/icons-material/Share'
import type { ImageItem } from '../types'
import RenewingThumbnail from './RenewingThumbnail'

/**
 * Design mockups for #2100 — three alternative treatments distinguishing
 * LINKED collection members (the image lives elsewhere) from homed ones
 * (unmarked, per epic decision 19). These are throwaway design surfaces for
 * the product owner's pick, not component baselines: snapshots are disabled
 * and the file is removed before merge once a treatment is chosen.
 *
 * Constraints honoured by every mock: the link icon stays reserved for the
 * synchronized-pane toggle; no per-tile text labels; students see none of
 * this; sequence order interleaves homed and linked members unchanged; a
 * synchronized collection (never a home) shows no marks at all.
 */

type Treatment = 'glyph-badge' | 'dashed-frame' | 'badge-and-frame'

const COLLECTION_ID = 2

function makeImage(id: number, name: string, home: 'here' | 'category' | 'collection'): ImageItem {
  return {
    id,
    name,
    thumb: '/hriv-splash2.jpg',
    tileSources: '/sample.dzi',
    categoryId: home === 'category' ? 5 : null,
    homeCollectionId: home === 'here' ? COLLECTION_ID : home === 'collection' ? 9 : null,
    active: true,
    sortOrder: id,
    version: 1,
  }
}

const MEMBERS: { image: ImageItem; linkedHome: string | null }[] = [
  { image: makeImage(101, 'Type I — early', 'here'), linkedHome: null },
  { image: makeImage(102, 'Type II — early', 'here'), linkedHome: null },
  { image: makeImage(103, 'Cartilage — trachea', 'category'), linkedHome: 'Histology › Cartilage' },
  { image: makeImage(104, 'Type I — late', 'here'), linkedHome: null },
  { image: makeImage(105, 'Bone — compact', 'collection'), linkedHome: 'Bone types' },
  { image: makeImage(106, 'Type II — late', 'here'), linkedHome: null },
  { image: makeImage(107, 'Skin — thick', 'category'), linkedHome: 'Histology › Skin' },
  { image: makeImage(108, 'Type I — resolving', 'here'), linkedHome: null },
]

const isLinked = (m: (typeof MEMBERS)[number]) => m.linkedHome != null

/** The corner badge (treatment A/C) — the share glyph marks a tile whose
 *  image is shared into this collection while living elsewhere. `mirrored`
 *  (manage dialog) matches the remove control exactly — same size, same
 *  height, opposite corner. */
function LinkedBadge({ mirrored = false }: { mirrored?: boolean }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        position: 'absolute',
        top: mirrored ? -8 : 2,
        left: mirrored ? 0 : 2,
        width: mirrored ? 22 : 18,
        height: mirrored ? 22 : 18,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'background.paper',
        color: 'text.secondary',
        boxShadow: 1,
        '& svg': { fontSize: mirrored ? 14 : 12 },
      }}
    >
      <ShareIcon />
    </Box>
  )
}

/** The dashed frame (treatment B/C) — a quiet "borrowed tile" outline. */
function DashedFrame() {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        position: 'absolute',
        inset: 1,
        border: '2px dashed',
        borderColor: 'info.main',
        borderRadius: 1,
        pointerEvents: 'none',
      }}
    />
  )
}

function TileMark({ treatment, mirrored = false }: { treatment: Treatment; mirrored?: boolean }) {
  if (treatment === 'glyph-badge') return <LinkedBadge mirrored={mirrored} />
  if (treatment === 'dashed-frame') return <DashedFrame />
  return (
    <>
      <DashedFrame />
      <LinkedBadge mirrored={mirrored} />
    </>
  )
}

/** Filmstrip tile replicating SequenceThumbnailStrip markup, with the
 *  treatment applied to linked members only. */
function FilmstripMock({ treatment }: { treatment: Treatment }) {
  return (
    <Box sx={{ width: 660 }}>
      <Box sx={{ display: 'flex', gap: 1, pb: 1, overflowX: 'auto' }}>
        {MEMBERS.map((m, index) => {
          const linked = isLinked(m)
          const tile = (
            <Box
              key={m.image.id}
              component="button"
              type="button"
              aria-label={
                linked
                  ? `Go to ${m.image.name} — linked, lives in ${m.linkedHome}`
                  : `Go to ${m.image.name}`
              }
              aria-current={index === 0 ? 'true' : undefined}
              sx={{
                outline: index === 0 ? '4px solid' : '1px solid',
                outlineColor: index === 0 ? 'primary.main' : 'divider',
                outlineOffset: index === 0 ? -4 : -1,
                position: 'relative',
                flex: '0 0 auto',
                p: 0,
                border: 'none',
                bgcolor: 'transparent',
                cursor: 'pointer',
                borderRadius: 1,
                lineHeight: 0,
              }}
            >
              <RenewingThumbnail
                image={m.image}
                alt={m.image.name}
                onImageRenewed={() => {}}
                draggable={false}
                sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1 }}
              />
              {linked && <TileMark treatment={treatment} />}
              <Box
                component="span"
                aria-hidden
                sx={{
                  position: 'absolute',
                  right: 3,
                  bottom: 3,
                  minWidth: 14,
                  px: 0.25,
                  borderRadius: 0.5,
                  fontSize: 10,
                  fontWeight: 'medium',
                  lineHeight: '14px',
                  textAlign: 'center',
                  color: 'common.white',
                  bgcolor: 'rgba(0,0,0,0.55)',
                }}
              >
                {index + 1}
              </Box>
            </Box>
          )
          return linked ? (
            <Tooltip
              key={m.image.id}
              title={`Linked — this image lives in ${m.linkedHome}; removing it here leaves it there`}
            >
              {tile}
            </Tooltip>
          ) : (
            tile
          )
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        Positions 3, 5 and 7 are linked; the rest live here. Sequence order is unchanged.
      </Typography>
    </Box>
  )
}

/** Manage-dialog tile grid replicating MemberTileFace markup + the corner
 *  remove control, with the treatment on linked members. */
function ManageGridMock({ treatment }: { treatment: Treatment }) {
  const homedCount = MEMBERS.filter((m) => !isLinked(m)).length
  const linkedCount = MEMBERS.length - homedCount
  return (
    <Box sx={{ width: 620 }}>
      <Typography variant="h6" component="div">
        Manage images — Epithelium
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {homedCount} images live here · {linkedCount} linked from elsewhere
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
        {MEMBERS.map((m) => {
          const linked = isLinked(m)
          const tile = (
            <Box key={m.image.id} sx={{ position: 'relative', width: 84 }}>
              <Box sx={{ position: 'relative', width: 72, mx: 'auto' }}>
                <RenewingThumbnail
                  image={m.image}
                  alt=""
                  onImageRenewed={() => {}}
                  draggable={false}
                  sx={{
                    width: 72,
                    height: 72,
                    objectFit: 'cover',
                    borderRadius: 1,
                    display: 'block',
                  }}
                />
                {linked && treatment !== 'glyph-badge' && <DashedFrame />}
              </Box>
              {/* Badge sits in the outer tile box so it mirrors the remove
                  control exactly — same height, opposite corner. */}
              {linked && treatment !== 'dashed-frame' && <LinkedBadge mirrored />}
              <IconButton
                aria-label={
                  linked ? `Remove ${m.image.name} from this collection` : `Remove ${m.image.name}`
                }
                size="small"
                sx={{
                  position: 'absolute',
                  top: -8,
                  right: 0,
                  bgcolor: 'background.paper',
                  boxShadow: 1,
                  width: 22,
                  height: 22,
                  '& svg': { fontSize: 14 },
                }}
              >
                <CloseIcon />
              </IconButton>
              <Typography
                variant="caption"
                color="text.secondary"
                align="center"
                noWrap
                sx={{ display: 'block', mt: 0.5 }}
              >
                {m.image.name}
              </Typography>
            </Box>
          )
          return linked ? (
            <Tooltip
              key={m.image.id}
              title={`Linked — lives in ${m.linkedHome}. Remove takes it out of this collection only.`}
            >
              {tile}
            </Tooltip>
          ) : (
            tile
          )
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
        Captions stay plain names — no per-tile text labels. Linked tiles read "Remove from this
        collection"; homed tiles offer Move and Delete instead.
      </Typography>
    </Box>
  )
}

/** Image-details rows as they would appear in the viewer drawer — Location
 *  (the one home) and Also in (other collections linking the image, each a
 *  link that opens it). */
function DetailsMock() {
  const mockLink = (label: string) => (
    <Link
      key={label}
      href="#"
      underline="hover"
      variant="body2"
      onClick={(e) => e.preventDefault()}
    >
      {label}
    </Link>
  )
  const rows: [string, React.ReactNode][] = [
    ['Location:', 'Collection: Epithelium'],
    [
      'Also in:',
      <>
        {['Stain comparison', 'Exam review 2026'].flatMap((label, i) => [
          i > 0 ? ', ' : '',
          mockLink(label),
        ])}
        {' (+1 more)'}
      </>,
    ],
    ['Copyright:', '© 2026 BCIT'],
    ['Programs:', 'Histology'],
    ['Created:', 'September 1, 2026'],
    ['Dimensions:', '4096 × 3072'],
  ]
  return (
    <Box sx={{ width: 340, p: 2, bgcolor: 'background.paper', borderRadius: 1, boxShadow: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        Image details — Type I — early
      </Typography>
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map(([label, value]) => (
          <Box key={label} sx={{ display: 'flex', gap: 0.75, mb: 0.5 }}>
            <Typography
              variant="body2"
              color="text.secondary"
              component="dt"
              sx={{ flexShrink: 0 }}
            >
              {label}
            </Typography>
            <Typography variant="body2" component="dd" sx={{ m: 0 }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
      <Divider sx={{ my: 1 }} />
      <Typography variant="caption" color="text.secondary">
        "Also in" links open the collections the caller may open, with a count for the rest.
        Students see neither row.
      </Typography>
    </Box>
  )
}

/** Manage-images table with the Category column as Location and the
 *  Collections column as Also in (the home excluded). */
function TableMock() {
  const mockLink = (label: string) => (
    <Link key={label} href="#" underline="hover" onClick={(e) => e.preventDefault()}>
      {label}
    </Link>
  )
  const rows: [string, string, string[]][] = [
    ['Type I — early', 'Collection: Epithelium', ['Stain comparison', 'Exam review 2026']],
    ['Cartilage — trachea', 'Histology › Cartilage', ['Epithelium']],
    ['Bone — compact', 'Collection: Bone types', ['Epithelium', 'Exam review 2026']],
    ['Skin — thick', 'Histology › Skin', ['Epithelium']],
    ['Loose fibrous CT', 'Histology › Connective tissue', []],
    ['Blood — smear', 'Browse root', []],
  ]
  return (
    <Box sx={{ width: 640 }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            <TableCell>Location</TableCell>
            <TableCell>Also in</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map(([name, location, alsoIn]) => (
            <TableRow key={name}>
              <TableCell>{name}</TableCell>
              <TableCell>{location}</TableCell>
              <TableCell>
                {alsoIn.length === 0
                  ? '—'
                  : alsoIn.flatMap((label, i) => [i > 0 ? ', ' : '', mockLink(label)])}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        Location is where the image lives (category path, collection, or Browse root); Also in lists
        other collections linking it, never its home. The Location filter includes collections.
      </Typography>
    </Box>
  )
}

/** Synchronized collections are never homes — every member is linked, so
 *  marking them would be pure noise. Nothing extra is shown. */
function SynchronizedMock() {
  return (
    <Box sx={{ width: 420 }}>
      <Box sx={{ display: 'flex', gap: 1 }}>
        {[201, 202, 203, 204].map((id, i) => (
          <Box
            key={id}
            sx={{
              position: 'relative',
              width: 96,
              aspectRatio: '200 / 130',
              borderRadius: 1,
              overflow: 'hidden',
              bgcolor: 'grey.900',
            }}
          >
            <RenewingThumbnail
              image={makeImage(id, `Pane ${i + 1}`, 'category')}
              alt={`Pane ${i + 1}`}
              onImageRenewed={() => {}}
              draggable={false}
              sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
            <Box
              component="span"
              aria-hidden
              sx={{
                position: 'absolute',
                top: 8,
                left: 8,
                width: 24,
                height: 24,
                borderRadius: '50%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: 'primary.main',
                color: 'primary.contrastText',
                typography: 'caption',
                fontWeight: 600,
                boxShadow: 1,
              }}
            >
              {i + 1}
            </Box>
          </Box>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
        Position-map panes carry no linked marks even though every member is linked.
      </Typography>
    </Box>
  )
}

const meta = {
  title: 'Design/Homed vs linked treatment (#2100)',
  parameters: {
    layout: 'padded',
    // Throwaway design surfaces — never Chromatic baselines.
    chromatic: { disableSnapshot: true },
  },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const AGlyphBadgeFilmstrip: Story = {
  name: 'A — Share badge · filmstrip',
  render: () => (
    <Box data-testid="mock">
      <FilmstripMock treatment="glyph-badge" />
    </Box>
  ),
}

export const BDashedFrameFilmstrip: Story = {
  name: 'B — Dashed frame · filmstrip',
  render: () => (
    <Box data-testid="mock">
      <FilmstripMock treatment="dashed-frame" />
    </Box>
  ),
}

export const CBadgeAndFrameFilmstrip: Story = {
  name: 'C — Badge + frame · filmstrip',
  render: () => (
    <Box data-testid="mock">
      <FilmstripMock treatment="badge-and-frame" />
    </Box>
  ),
}

export const AGlyphBadgeManage: Story = {
  name: 'A — Share badge · manage dialog',
  render: () => <ManageGridMock treatment="glyph-badge" />,
}

export const BDashedFrameManage: Story = {
  name: 'B — Dashed frame · manage dialog',
  render: () => <ManageGridMock treatment="dashed-frame" />,
}

export const CBadgeAndFrameManage: Story = {
  name: 'C — Badge + frame · manage dialog',
  render: () => <ManageGridMock treatment="badge-and-frame" />,
}

export const DetailsLocationAlsoIn: Story = {
  name: 'Image details — Location and Also in',
  render: () => <DetailsMock />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Location:')).toBeInTheDocument()
    await expect(canvas.getByText('Also in:')).toBeInTheDocument()
  },
}

export const ManageTableColumns: Story = {
  name: 'Manage table — Location / Also in columns',
  render: () => <TableMock />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('columnheader', { name: 'Location' })).toBeInTheDocument()
    await expect(canvas.getByRole('columnheader', { name: 'Also in' })).toBeInTheDocument()
  },
}

export const SynchronizedUnmarked: Story = {
  name: 'Synchronized — no marks',
  render: () => <SynchronizedMock />,
}
