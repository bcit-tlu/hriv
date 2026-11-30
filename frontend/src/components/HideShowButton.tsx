import Button from '@mui/material/Button'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { getVisibilityColors } from '../theme'
import { useColorMode } from '../useColorMode'

export interface HideShowButtonProps {
  /** Item noun in the label — "Image", "Collection", "Board". */
  noun: string
  /** The item is hidden — the button offers Show. */
  hidden: boolean
  /** Called with the requested next state. Omit only when `disabled`. */
  onToggle?: (hidden: boolean) => void
  disabled?: boolean
  /**
   * Locked-state label carrying the reason the caller cannot change the
   * hidden state ("Hidden by Category", "Hidden") — replaces the
   * Hide/Show label and forces the hidden presentation even when the item
   * itself is only hidden by ancestry.
   */
  disabledLabel?: string
  /** aria-label override for the locked state — defaults to the
   *  `disabledLabel` itself (Label in Name). */
  disabledAriaLabel?: string
}

/**
 * The dialog-header Hide/Show control (#2028): hidden rides this button,
 * not the "Visible to" audience radio, so the two stored fields map to two
 * controls. Mirrors the Edit Image convention — eye + primary "Hide" ↔
 * greyscale eye-off "Show" — and reports locked states as a disabled,
 * reason-labelled button ("Hidden by Category").
 */
export default function HideShowButton({
  noun,
  hidden,
  onToggle,
  disabled = false,
  disabledLabel,
  disabledAriaLabel,
}: HideShowButtonProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)
  // `inactive` = the item is in a hidden state — eye-off glyph and the
  // inactive palette, whether the button toggles or only reports the state.
  // A merely-blocked action (no disabledLabel) keeps plain MUI disabled
  // styling — the palette is reserved for the hidden state itself.
  const inactive = hidden || disabledLabel != null
  const label = disabledLabel ?? (hidden ? `Show ${noun}` : `Hide ${noun}`)
  // WCAG Label in Name: the accessible name starts with the visible label so
  // voice control can activate the button by what it reads ("click Hide
  // Board"), with the audience context appended.
  const ariaLabel = disabledLabel
    ? (disabledAriaLabel ?? disabledLabel)
    : hidden
      ? `Show ${noun} to students`
      : `Hide ${noun} from students`

  return (
    <Button
      size="small"
      variant="text"
      startIcon={inactive ? <VisibilityOff /> : <Visibility />}
      onClick={onToggle ? () => onToggle(!hidden) : undefined}
      disabled={disabled}
      aria-label={ariaLabel}
      sx={
        inactive
          ? {
              color: visColors.inactive,
              filter: 'grayscale(100%)',
              '&.Mui-disabled': { color: visColors.inactive },
            }
          : undefined
      }
    >
      {label}
    </Button>
  )
}
