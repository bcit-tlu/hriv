import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import type { ImageItem } from '../types'
import SequenceThumbnailStrip from './SequenceThumbnailStrip'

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

const IMAGES = [
  makeImage(101, 'Skull — frontal'),
  makeImage(102, 'Skull — lateral'),
  makeImage(103, 'Skull — occipital'),
  makeImage(104, 'Mandible — left'),
  makeImage(105, 'Mandible — right'),
  makeImage(106, 'Maxilla — anterior'),
]

interface StoryArgs {
  images: ImageItem[]
  overlay?: boolean
  hidden?: boolean
}

function SequenceThumbnailStripExample(args: StoryArgs) {
  const [index, setIndex] = useState(0)
  const current = args.images[index] ?? args.images[0]
  return (
    <Box sx={{ width: 620 }}>
      <SequenceThumbnailStrip
        collectionId={2}
        images={args.images}
        current={current}
        failedIds={new Set()}
        markersEnabled={false}
        hidden={args.hidden ?? false}
        onSelect={(image) => setIndex(args.images.findIndex((img) => img.id === image.id))}
        onImageRenewed={() => {}}
        adminAccess={false}
        position={`${index + 1} of ${args.images.length}`}
        overlay={args.overlay}
      />
    </Box>
  )
}

const meta = {
  title: 'Components/SequenceThumbnailStrip',
  component: SequenceThumbnailStripExample,
  args: {
    images: IMAGES,
    overlay: false,
    hidden: false,
  },
} satisfies Meta<typeof SequenceThumbnailStripExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByTestId('sequence-position')).toHaveTextContent('1 of 6')
    await userEvent.click(canvas.getByRole('button', { name: 'Go to Skull — lateral' }))
    await expect(canvas.getByTestId('sequence-position')).toHaveTextContent('2 of 6')
    await expect(canvas.getByRole('button', { name: 'Go to Skull — lateral' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  },
}

export const Overflowing: Story = {
  name: 'Overflowing (scroll arrows)',
  args: {
    images: Array.from({ length: 24 }, (_, i) => makeImage(200 + i, `Slide ${i + 1}`)),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Scroll thumbnails right' }))
  },
}

/** Full-page mode — the translucent bar sits on the fullscreen viewport. */
export const Overlay: Story = {
  args: { overlay: true },
  decorators: [
    (Story) => (
      <Box sx={{ bgcolor: 'grey.700', p: 0 }}>
        <Story />
      </Box>
    ),
  ],
}

export const HiddenCollection: Story = {
  name: 'Hidden Collection',
  args: { hidden: true },
}

/** A hidden image: greyscale thumb plus the eye-off badge. */
export const HiddenImage: Story = {
  name: 'Hidden Image',
  args: {
    images: IMAGES.map((img) => (img.id === 102 ? { ...img, active: false } : img)),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const thumb = canvas.getByRole('button', {
      name: 'Go to Skull — lateral (hidden from students)',
    })
    await expect(within(thumb).getByTestId('hidden-image-badge')).toBeInTheDocument()
  },
}
