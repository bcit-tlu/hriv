import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import VisibilityStateMenu from './VisibilityStateMenu'

const meta = {
  title: 'Components/VisibilityStateMenu',
  component: VisibilityStateMenu,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The trigger reports the current state and opens a menu to change it. Inherited hiding names the parent lock. A busy dialog disables the trigger.',
      },
    },
  },
  args: { noun: 'category', hidden: false, onToggle: () => {} },
} satisfies Meta<typeof VisibilityStateMenu>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  name: 'Visible — offers Hide',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = canvas.getByRole('button', { name: 'Category visibility: Visible' })
    await expect(trigger).toHaveTextContent('Visible')
    // The menu is a portal — query the document body.
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(trigger)
    await waitFor(() => expect(body.getByRole('menuitem', { name: 'Hide category' })).toBeVisible())
  },
}

export const HiddenItem: Story = {
  name: 'Hidden — offers Show',
  args: { hidden: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = canvas.getByRole('button', { name: 'Category visibility: Hidden' })
    await expect(trigger).toHaveTextContent('Hidden')
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(trigger)
    await waitFor(() => expect(body.getByRole('menuitem', { name: 'Show category' })).toBeVisible())
  },
}

export const InheritedHidden: Story = {
  name: 'Locked — ancestor-hidden',
  args: {
    inheritedHidden: true,
    inheritedLabel: 'Hidden by parent',
    inheritedTooltip: 'This category is hidden because a parent category is hidden.',
  },
  parameters: {
    docs: {
      description: {
        story:
          'An ancestor hides the item — the lock lives there, not on this item, so the trigger degrades to an informational disabled pill and opens no menu.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const btn = canvas.getByRole('button', { name: 'Category visibility: Hidden by parent' })
    await expect(btn).toBeDisabled()
    await expect(btn).toHaveTextContent('Hidden by parent')
  },
}

export const DisabledState: Story = {
  name: 'Locked — no menu available',
  args: { disabled: true },
  parameters: {
    docs: {
      description: {
        story: 'While a dialog saves, the state stays readable but the trigger loses its chevron.',
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const btn = canvas.getByRole('button', { name: 'Category visibility: Visible' })
    await expect(btn).toBeDisabled()
    await expect(btn).toHaveTextContent('Visible')
  },
}
