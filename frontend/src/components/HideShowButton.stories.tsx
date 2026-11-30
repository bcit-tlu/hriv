import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import HideShowButton from './HideShowButton'

const meta = {
  title: 'Components/HideShowButton',
  component: HideShowButton,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The dialog-header Hide/Show control (#2028): `hidden` rides this button, not the "Visible to" audience radio — eye + primary "Hide" ↔ greyscale eye-off "Show". Locked states render as a disabled button whose label carries the reason ("Hidden by Category"); a merely-blocked action (audience is Private) greys without a reason label.',
      },
    },
  },
  args: { noun: 'Collection', hidden: false, onToggle: () => {} },
} satisfies Meta<typeof HideShowButton>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: /hide from students/i })).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: /hide from students/i })).toHaveTextContent(
      'Hide Collection',
    )
  },
}

export const HiddenItem: Story = {
  name: 'Hidden — offers Show',
  args: { hidden: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: /show to students/i })).toHaveTextContent(
      'Show Collection',
    )
  },
}

export const HiddenByCategory: Story = {
  name: 'Locked — reason in the label',
  args: {
    hidden: true,
    disabled: true,
    disabledLabel: 'Hidden by Category',
    disabledAriaLabel: 'Visibility: Hidden by category',
  },
  parameters: {
    docs: {
      description: {
        story:
          'When the hidden state comes from somewhere the caller cannot change — ancestry or a curator — the button reports it as a disabled reason label, the Edit Image convention.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const btn = canvas.getByRole('button', { name: /hidden by category/i })
    await expect(btn).toBeDisabled()
    await expect(btn).toHaveTextContent('Hidden by Category')
  },
}

export const PrivateAudience: Story = {
  name: 'Blocked — Private audience greys it',
  args: { disabled: true },
  parameters: {
    docs: {
      description: {
        story:
          'A private item can never be hidden — while the audience is Private the button greys (the other half of the mutual exclusion), with the normal Hide label and plain disabled styling.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const btn = canvas.getByRole('button', { name: /hide from students/i })
    await expect(btn).toBeDisabled()
    await expect(btn).toHaveTextContent('Hide Collection')
  },
}
