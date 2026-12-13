import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { ColorModeContext, type ColorMode, type ColorModePreference } from '../colorModeContext'
import PreferencesDialog from './PreferencesDialog'

interface PreferencesDialogStoryArgs {
  mode: ColorMode
  preference: ColorModePreference
}

function PreferencesDialogExample(args: PreferencesDialogStoryArgs) {
  const [preference, setPreference] = useState(args.preference)
  return (
    <ColorModeContext.Provider
      value={{
        mode: args.mode,
        preference,
        setPreference,
        toggleMode: () => {},
      }}
    >
      <PreferencesDialog open onClose={() => {}} />
    </ColorModeContext.Provider>
  )
}

const meta = {
  title: 'Components/PreferencesDialog',
  component: PreferencesDialogExample,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Per-user preferences opened from the profile popover. Currently hosts the theme picker: a Light / Dark / System toggle group where System clears the persisted preference so the UI follows the OS setting.',
      },
    },
  },
  argTypes: {
    mode: { control: 'inline-radio', options: ['light', 'dark'] },
    preference: { control: 'inline-radio', options: ['light', 'dark', 'auto'] },
  },
  args: {
    mode: 'light',
    preference: 'light',
  },
} satisfies Meta<typeof PreferencesDialogExample>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  render: (args) => <PreferencesDialogExample {...args} />,
}

export const DarkPreference: Story = {
  name: 'Dark Preference',
  args: { preference: 'dark', mode: 'dark' },
  render: (args) => <PreferencesDialogExample {...args} />,
}

export const SystemPreference: Story = {
  name: 'System Preference',
  args: { preference: 'auto', mode: 'dark' },
  parameters: {
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  render: (args) => <PreferencesDialogExample {...args} />,
}

export const PickDark: Story = {
  name: 'Pick Dark',
  render: (args) => <PreferencesDialogExample {...args} />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dark = await body.findByRole('button', { name: 'Dark theme' })
    await userEvent.click(dark)
    await expect(dark).toHaveAttribute('aria-pressed', 'true')
    await expect(body.getByRole('button', { name: 'Light theme' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  },
}
