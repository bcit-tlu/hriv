import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import MarkerPlaybackBar from './MarkerPlaybackBar'

const meta = {
  title: 'Components/MarkerPlaybackBar',
  component: MarkerPlaybackBar,
  args: {
    count: 4,
    index: 1,
    title: 'Lecture pins',
    source: 'instructor',
    playing: false,
    settled: false,
    onFirst: fn(),
    onPrev: fn(),
    onPlayPause: fn(),
    onNext: fn(),
  },
  parameters: {
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
} satisfies Meta<typeof MarkerPlaybackBar>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {}

export const Unstarted: Story = {
  args: { index: null, title: null, source: undefined },
}

export const Playing: Story = {
  args: { playing: true, settled: true },
}

export const Paused: Story = {
  args: { playing: false, settled: true },
}

/** Full-page presenter look: body1 readout, 28px provenance disc
 *  (operator ruling 2026-12-09). Kept opaque — a mid-fade frame is
 *  intentionally receded chrome and can't meet text contrast. */
export const FullPage: Story = {
  args: { playing: false, settled: true, opacity: 1 },
}

export const PublicProvenance: Story = {
  args: { index: 2, title: 'Class board', source: 'public' },
}

export const MineProvenance: Story = {
  args: { index: 0, title: 'Architecture inspiration', source: 'mine' },
}

export const Empty: Story = {
  args: { count: 0, index: null, title: null, source: undefined },
}
