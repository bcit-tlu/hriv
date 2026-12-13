import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import BrightnessAutoIcon from '@mui/icons-material/BrightnessAuto'
import DarkModeIcon from '@mui/icons-material/DarkMode'
import LightModeIcon from '@mui/icons-material/LightMode'
import { useColorMode } from '../useColorMode'
import type { ColorModePreference } from '../colorModeContext'

export interface PreferencesDialogProps {
  open: boolean
  onClose: () => void
}

const themeButtonSx = {
  flexDirection: 'column' as const,
  gap: 0.5,
  py: 1.25,
  textTransform: 'none' as const,
}

/**
 * Per-user preferences, reached from the profile popover. Currently hosts the
 * colour-mode picker (moved out of the app bar): Light / Dark / System, where
 * System clears the persisted preference so the UI follows the OS
 * `prefers-color-scheme` setting.
 */
export default function PreferencesDialog({ open, onClose }: PreferencesDialogProps) {
  const { mode, preference, setPreference } = useColorMode()
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Preferences</DialogTitle>
      <DialogContent>
        <Typography variant="subtitle2" component="h2" gutterBottom>
          Theme
        </Typography>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          value={preference}
          aria-label="Theme"
          onChange={(_, value: ColorModePreference | null) => {
            if (value) setPreference(value)
          }}
        >
          <ToggleButton value="light" aria-label="Light theme" sx={themeButtonSx}>
            <LightModeIcon fontSize="small" />
            Light
          </ToggleButton>
          <ToggleButton value="dark" aria-label="Dark theme" sx={themeButtonSx}>
            <DarkModeIcon fontSize="small" />
            Dark
          </ToggleButton>
          <ToggleButton value="auto" aria-label="System theme" sx={themeButtonSx}>
            <BrightnessAutoIcon fontSize="small" />
            System
          </ToggleButton>
        </ToggleButtonGroup>
        {preference === 'auto' && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Following this device's appearance (currently {mode} mode).
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose}>
          Close
        </Button>
      </DialogActions>
    </Dialog>
  )
}
