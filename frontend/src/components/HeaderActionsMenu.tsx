import { useState } from 'react'
import { flushSync } from 'react-dom'
import type { ReactNode } from 'react'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import type { SxProps, Theme } from '@mui/material/styles'

/** One secondary action in a page-header overflow menu (#2139). Callers
 *  build the list with their own gating and dispatch on `key` via the
 *  `onSelect` prop — keeping items data-only sidesteps the React compiler
 *  refs rule, which cannot trace callbacks stored in plain objects. */
export interface HeaderActionItem {
  key: string
  label: string
  /** Shown as the menu item's ListItemIcon and the collapsed button's
   *  startIcon — pass `fontSize="small"`. */
  icon?: ReactNode
  disabled?: boolean
  /** Tooltip on the collapsed single-item button (a ⋮ menu item cannot
   *  show one — disabled items swallow pointer events). */
  tooltip?: string
  /** Renders a divider above the item in menu mode. */
  dividerBefore?: boolean
  testId?: string
}

interface HeaderActionsMenuProps {
  /** aria-label on the ⋮ trigger, e.g. "More browse actions". */
  label: string
  items: HeaderActionItem[]
  /** Fires with the picked item's `key` — call sites switch on it. */
  onSelect: (key: string) => void
  /** Desaturation/state sx applied to whichever control renders. */
  sx?: SxProps<Theme>
}

/** The page-header action pattern shared by Browse, the image view and the
 *  collection detail (#2139): status/primary controls stay visible and the
 *  remaining verbs collapse into a right-edge ⋮. Zero items render nothing;
 *  a single item collapses back into the outlined button it replaced so a
 *  lone action never costs an extra click. */
export default function HeaderActionsMenu({ label, items, onSelect, sx }: HeaderActionsMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)

  if (items.length === 0) {
    return null
  }

  if (items.length === 1) {
    const item = items[0]
    const button = (
      <Button
        variant="outlined"
        size="small"
        startIcon={item.icon}
        onClick={() => onSelect(item.key)}
        disabled={item.disabled}
        data-testid={item.testId}
        sx={sx}
      >
        {item.label}
      </Button>
    )
    return item.tooltip != null ? (
      <Tooltip title={item.tooltip}>
        <span>{button}</span>
      </Tooltip>
    ) : (
      button
    )
  }

  return (
    <>
      <IconButton
        size="small"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={anchor != null || undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={sx}
      >
        <MoreVertIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor != null} onClose={() => setAnchor(null)}>
        {items.flatMap((item) => {
          const menuItem = (
            <MenuItem
              key={item.key}
              disabled={item.disabled}
              data-testid={item.testId}
              onClick={() => {
                // Commit the close before dispatching: while the menu is
                // open, MUI's focus trap pulls document focus back inside,
                // which breaks actions that need focus outside the menu —
                // e.g. copyViewLink's execCommand clipboard fallback on
                // browsers without the Clipboard API (devin-review, #2140).
                flushSync(() => setAnchor(null))
                onSelect(item.key)
              }}
            >
              {item.icon != null && <ListItemIcon sx={{ minWidth: 32 }}>{item.icon}</ListItemIcon>}
              {item.label}
            </MenuItem>
          )
          return item.dividerBefore
            ? [<Divider key={`${item.key}-divider`} />, menuItem]
            : [menuItem]
        })}
      </Menu>
    </>
  )
}
