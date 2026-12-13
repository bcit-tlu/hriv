import type { Meta, StoryObj } from '@storybook/react-vite'
import Box from '@mui/material/Box'
import { ColorModeContext, type ColorMode, type ColorModePreference } from '../colorModeContext'
import ColorModeToggle from './ColorModeToggle'

interface ColorModeToggleStoryArgs {
  mode: ColorMode
  preference: ColorModePreference
}

function ColorModeToggleExample(args: ColorModeToggleStoryArgs) {
  return (
    <ColorModeContext.Provider
      value={{
        mode: args.mode,
        preference: args.preference,
        setPreference: () => {},
        toggleMode: () => {},
      }}
    >
      <Box sx={{ bgcolor: 'background.paper', color: 'text.primary', p: 2, borderRadius: 1 }}>
        <ColorModeToggle iconButtonSx={{ color: 'text.secondary' }} />
      </Box>
    </ColorModeContext.Provider>
  )
}

const meta = {
  title: 'Components/ColorModeToggle',
  component: ColorModeToggleExample,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Three-way theme picker icon button that cycles Light → Dark → Auto on the login screen. Signed-in theme selection lives in the Preferences dialog instead.',
      },
    },
  },
  argTypes: {
    mode: { control: 'inline-radio', options: ['light', 'dark'] },
    preference: { control: 'inline-radio', options: ['light', 'dark', 'auto'] },
  },
  args: {
    mode: 'light',
    preference: 'auto',
  },
} satisfies Meta<typeof ColorModeToggleExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  render: (args) => <ColorModeToggleExample {...args} />,
}

export const LightPreference: Story = {
  name: 'Light Preference',
  args: { preference: 'light', mode: 'light' },
  render: (args) => <ColorModeToggleExample {...args} />,
}

export const DarkPreference: Story = {
  name: 'Dark Preference',
  args: { preference: 'dark', mode: 'dark' },
  render: (args) => <ColorModeToggleExample {...args} />,
}

export const AutoPreference: Story = {
  name: 'Auto Preference',
  args: { preference: 'auto', mode: 'light' },
  render: (args) => <ColorModeToggleExample {...args} />,
}
