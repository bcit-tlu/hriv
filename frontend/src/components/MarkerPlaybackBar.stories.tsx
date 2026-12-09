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

export const PublicProvenance: Story = {
  args: { index: 2, title: 'Class board', source: 'public' },
}

export const MineProvenance: Story = {
  args: { index: 0, title: 'Architecture inspiration', source: 'mine' },
}

export const Empty: Story = {
  args: { count: 0, index: null, title: null, source: undefined },
}
