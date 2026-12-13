import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect } from 'storybook/test'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import LinkedMemberBadge from './LinkedMemberBadge'

const meta = {
  title: 'Components/LinkedMemberBadge',
  component: LinkedMemberBadge,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Design-A linked-member marker (epic #2091): a circular badge carrying the Share glyph at a linked member tile’s top-left corner — “this tile points at an image that lives elsewhere”. Homed members render no mark; synchronized collections and students never see it.',
      },
    },
  },
  args: { homeLabel: 'Epithelium' },
} satisfies Meta<typeof LinkedMemberBadge>

export default meta

type Story = StoryObj<typeof meta>

/** The badge is absolutely positioned — the host box stands in for a tile. */
function HostTile({ children, size }: { children: ReactNode; size: number }) {
  return (
    <Box
      sx={{
        position: 'relative',
        width: size,
        height: size,
        borderRadius: 1,
        bgcolor: 'action.hover',
      }}
    >
      {children}
    </Box>
  )
}

export const Basic: Story = {
  render: (args) => (
    <HostTile size={96}>
      <LinkedMemberBadge {...args} sx={{ top: -8, left: 0 }} />
    </HostTile>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByTestId('linked-member-badge')).toBeInTheDocument()
    await expect(
      canvas.getByRole('img', { name: /the image lives in “Epithelium”/ }),
    ).toBeInTheDocument()
  },
}

/** The two shipped sizes: 22×22 mirrors the Manage dialog's remove control;
 *  the filmstrip uses 18px inside the thumb, clear of the position chip. */
export const ShipSizes: Story = {
  name: 'Ship Sizes',
  parameters: { controls: { disable: true } },
  render: (args) => (
    <Box sx={{ display: 'flex', gap: 3, alignItems: 'flex-end' }}>
      {[22, 18].map((size) => (
        <Box key={size} sx={{ textAlign: 'center' }}>
          <HostTile size={size === 22 ? 96 : 72}>
            <LinkedMemberBadge {...args} size={size} sx={{ top: -8, left: 0 }} />
          </HostTile>
          <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1 }}>
            {size}px
          </Typography>
        </Box>
      ))}
    </Box>
  ),
}

/** A freshly staged member whose home is not yet resolved falls back to a
 *  generic tooltip line. */
export const UnresolvedHome: Story = {
  name: 'Unresolved Home',
  args: { homeLabel: null },
  render: (args) => (
    <HostTile size={96}>
      <LinkedMemberBadge {...args} sx={{ top: -8, left: 0 }} />
    </HostTile>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('img', { name: /the image lives outside this collection/ }),
    ).toBeInTheDocument()
  },
}
