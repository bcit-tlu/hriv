import { useState } from 'react'
import type { SxProps, Theme } from '@mui/material/styles'
import Button from '@mui/material/Button'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { getVisibilityColors } from '../theme'
import { useColorMode } from '../useColorMode'

export interface VisibilityStateMenuProps {
  /**
   * Lower-case item noun in labels and aria — "category", "collection",
   * "image". Sentence case in the menu item ("Hide category"), first-letter
   * capitalized in the trigger aria ("Category visibility: …").
   */
  noun: string
  /** The item itself carries the hidden flag — the trigger offers Show. */
  hidden: boolean
  /** Called with the requested next state when the menu item is picked. */
  onToggle?: (hidden: boolean) => void
  /**
   * An ancestor hides the item — the trigger degrades to an informational,
   * disabled pill labelled `inheritedLabel`; no menu opens.
   */
  inheritedHidden?: boolean
  /** Locked-state label — "Hidden by parent", "Hidden by Category". */
  inheritedLabel?: string
  /** Tooltip explaining the inherited lock. */
  inheritedTooltip?: string
  /**
   * Non-inherited lock (busy dialog, an item that can never pair with
   * hidden) — the state pill renders disabled and opens no menu.
   */
  disabled?: boolean
  /**
   * Identity of the surfaced entity. An open menu closes when this changes —
   * browser-Back navigation between leaves would otherwise leave the menu
   * anchored to the previous entity's trigger.
   */
  contextKey?: string | number
  /** Caller state styling (page-hidden grayscale) merged onto the trigger. */
  sx?: SxProps<Theme>
}

/**
 * The #2150 state-oriented visibility control — a text pill that reports the
 * item's hidden state ("Visible" / "Hidden") and opens a one-action menu
 * ("Hide category" / "Show category") instead of acting as a one-shot verb
 * button. Three states: visible, hidden, and ancestor-hidden — the last is
 * an informational, disabled pill because the lock lives on the ancestor,
 * not the item. Used by the browse toolbar, the collection-detail and
 * image-view headers, and the edit dialogs' hide/show slot (replacing the
 * verb-style HideShowButton on those surfaces).
 */
export default function VisibilityStateMenu({
  noun,
  hidden,
  onToggle,
  inheritedHidden = false,
  inheritedLabel,
  inheritedTooltip,
  disabled = false,
  contextKey,
  sx,
}: VisibilityStateMenuProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)
  const [menu, setMenu] = useState<{ anchor: HTMLElement; contextKey?: string | number } | null>(
    null,
  )
  const nounLabel = noun.charAt(0).toUpperCase() + noun.slice(1)
  // Discard the anchor on navigation, including Back followed by Forward.
  if (menu && (menu.contextKey !== contextKey || inheritedHidden || disabled || !onToggle)) {
    setMenu(null)
  }
  const open = menu != null && menu.contextKey === contextKey

  if (inheritedHidden) {
    const locked = (
      <Button
        variant="text"
        size="small"
        startIcon={<VisibilityOff />}
        disabled
        aria-label={`${nounLabel} visibility: ${inheritedLabel ?? 'Hidden'}`}
        sx={[
          { '&.Mui-disabled': { color: visColors.inactive } },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        {inheritedLabel ?? 'Hidden'}
      </Button>
    )
    return inheritedTooltip ? (
      <Tooltip title={inheritedTooltip}>
        <span>{locked}</span>
      </Tooltip>
    ) : (
      locked
    )
  }

  const inactiveSx = { color: visColors.inactive, filter: 'grayscale(100%)' }
  const menuAvailable = !disabled && onToggle != null

  return (
    <>
      <Button
        variant="text"
        size="small"
        startIcon={hidden ? <VisibilityOff /> : <Visibility />}
        endIcon={menuAvailable ? <ArrowDropDownIcon fontSize="small" /> : undefined}
        onClick={(event) => setMenu({ anchor: event.currentTarget, contextKey })}
        disabled={!menuAvailable}
        aria-label={`${nounLabel} visibility: ${hidden ? 'Hidden' : 'Visible'}`}
        aria-haspopup={menuAvailable ? 'menu' : undefined}
        aria-expanded={open}
        color="primary"
        sx={[hidden ? inactiveSx : {}, ...(Array.isArray(sx) ? sx : [sx])]}
      >
        {hidden ? 'Hidden' : 'Visible'}
      </Button>
      {menuAvailable && (
        <Menu anchorEl={menu?.anchor ?? null} open={open} onClose={() => setMenu(null)}>
          <MenuItem
            onClick={() => {
              setMenu(null)
              onToggle(!hidden)
            }}
          >
            {hidden ? `Show ${noun}` : `Hide ${noun}`}
          </MenuItem>
        </Menu>
      )}
    </>
  )
}
