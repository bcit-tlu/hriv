import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import { makeCategory, makeCollectionSummary } from '../../tests/helpers/fixtures'
import { ImageLocationNavigation } from '../imageLocationNavigation'
import type { ImageDetailsDrawerProps } from './ImageDetailsDrawer'
import ImageDetailsDrawer, { ImageDetailsTrigger } from './ImageDetailsDrawer'

const IMAGE = {
  copyright: '© Museo del Duomo',
  createdAt: '2025-01-02T03:04:05Z',
  updatedAt: '2025-02-03T04:05:06Z',
  width: 4820,
  height: 3210,
  fileSize: 4_718_592,
} satisfies ImageDetailsDrawerProps['image']

interface StoryArgs {
  image: ImageDetailsDrawerProps['image']
  programNames: string[]
  groupNames: string[]
  measurement?: ImageDetailsDrawerProps['measurement']
  sourceInfo?: ImageDetailsDrawerProps['sourceInfo']
  membership?: ImageDetailsDrawerProps['membership']
  initialOpen: boolean
}

function ImageDetailsDrawerExample(args: StoryArgs) {
  const [open, setOpen] = useState(args.initialOpen)
  const triggerRef = useRef<HTMLButtonElement>(null)

  return (
    // Stands in for the OSD container the drawer is portaled into; the
    // trigger is positioned here because OSD's top-right dock is absent.
    <Box sx={{ position: 'relative', width: 720, height: 420, bgcolor: 'grey.900' }}>
      <Box sx={{ position: 'absolute', top: 8, right: 8, lineHeight: 0 }}>
        <ImageDetailsTrigger open={open} onOpenChange={setOpen} triggerRef={triggerRef} />
      </Box>
      <ImageDetailsDrawer
        image={args.image}
        collectionHomesEnabled
        programNames={args.programNames}
        groupNames={args.groupNames}
        measurement={args.measurement}
        sourceInfo={args.sourceInfo}
        membership={args.membership}
        open={open}
        onOpenChange={setOpen}
        triggerRef={triggerRef}
      />
    </Box>
  )
}

const meta = {
  title: 'Components/ImageDetailsDrawer',
  component: ImageDetailsDrawerExample,
  args: {
    image: {},
    programNames: [],
    groupNames: [],
    initialOpen: false,
  },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof ImageDetailsDrawerExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = canvas.getByRole('button', { name: 'Image details' })
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger)
    await expect(await canvas.findByRole('heading', { name: 'Image details' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Close image details' }))
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  },
}

export const Open: Story = {
  args: {
    image: { ...IMAGE, metadataExtra: { objective_power: 40 } },
    programNames: ['Architecture', 'European Art'],
    groupNames: ['Image Research'],
    measurement: { scale: 12, unit: 'mm' },
    sourceInfo: {
      originalFilename: 'duomo-archival-scan.tif',
      fileType: 'TIF',
      uploadedByName: 'Mira Patel',
      uploadedByRole: 'student',
    },
    initialOpen: true,
  },
}

export const CollectionHome: Story = {
  decorators: [
    (Story) => (
      <ImageLocationNavigation.Provider
        value={{
          categories: [
            makeCategory({
              id: 3,
              label: 'Architecture',
              collections: [
                makeCollectionSummary({
                  id: 12,
                  categoryId: 3,
                  name: 'Faculty Working Set',
                  type: 'sequence',
                  visibility: 'public',
                }),
              ],
            }),
          ],
          onOpenCollection: fn(),
          onNavigateCategory: fn(),
        }}
      >
        <Story />
      </ImageLocationNavigation.Provider>
    ),
  ],
  args: {
    initialOpen: true,
    image: {
      ...IMAGE,
      location: {
        categoryPath: 'Architecture',
        homeCollectionId: 12,
        homeCollectionName: 'Faculty Working Set',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const drawer = within(canvasElement)
    await expect(await drawer.findByRole('link', { name: 'Architecture' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\?cat=3$/),
    )
    await expect(drawer.getByRole('link', { name: 'Faculty Working Set' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\?collection=12$/),
    )
  },
}

export const WithInstructorNote: Story = {
  args: {
    image: {
      ...IMAGE,
      instructorNote:
        'Ask students to compare the façade proportions with the 1887 competition entries before revealing the architect. Keep the restoration dates for the follow-up discussion.',
    },
    initialOpen: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByTitle('Visible to instructors, staff and admins'),
    ).toBeInTheDocument()
    // Its own section below the metadata, after a divider.
    const divider = canvas.getByRole('separator')
    await expect(
      divider.compareDocumentPosition(canvas.getByTestId('image-details-instructor-note')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  },
}

export const WithMembership: Story = {
  args: {
    image: IMAGE,
    programNames: ['Architecture'],
    membership: (
      <Box>
        <Typography component="p" variant="body2" sx={{ fontWeight: 'medium' }}>
          This image is in these collections:
        </Typography>
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
          {['Italian Cathedrals', 'Renaissance Façades'].map((name) => (
            <Box component="li" key={name}>
              <Link href="?collection=1" underline="hover" variant="body2">
                {name}
              </Link>
            </Box>
          ))}
        </Box>
      </Box>
    ),
    initialOpen: true,
  },
}

export const LongValues: Story = {
  args: {
    image: {
      ...IMAGE,
      copyright:
        '© Museo Nazionale del Duomo — archival reproduction licensed for educational use under a long institutional credit line',
    },
    sourceInfo: {
      originalFilename: 'duomo-north-facade-ultra-high-resolution-archival-scan-2025-01.tif',
      fileType: 'TIF',
      uploadedByName: 'Mira Patel',
      uploadedByRole: 'instructor',
    },
    initialOpen: true,
  },
}
