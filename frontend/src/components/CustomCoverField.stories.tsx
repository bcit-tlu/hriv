import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import CustomCoverField from './CustomCoverField'

const meta = {
  title: 'Components/CustomCoverField',
  component: CustomCoverField,
  args: { canUpload: true, selected: false, onSelect: fn(), onReading: fn() },
} satisfies Meta<typeof CustomCoverField>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {}

export const Existing: Story = {
  args: { current: '/hriv-splash2.jpg', selected: true },
}

export const MemberPickerOnly: Story = {
  args: { ...Existing.args, canUpload: false },
}
