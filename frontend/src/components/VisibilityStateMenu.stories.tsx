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
          'The #2150 state-oriented visibility control: a text pill reports "Visible"/"Hidden" and opens a one-action menu ("Hide category"/"Show category") — a state trigger, not a verb button. Ancestor-hidden items degrade to a locked, reason-labelled pill; non-inherited locks (Private audience, busy dialog) disable the pill without a menu.',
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
        story:
          'A non-inherited lock (Private audience, busy dialog) — the state pill renders disabled and drops the menu chevron.',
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
