import { useEffect, useId, useRef, useState } from 'react'
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import ClickAwayListener from '@mui/material/ClickAwayListener'
import Paper from '@mui/material/Paper'
import Popper from '@mui/material/Popper'
import Typography from '@mui/material/Typography'
import { alpha } from '@mui/material/styles'
import type { SxProps, Theme } from '@mui/material/styles'
import type { ReactNode } from 'react'

interface FilterPopoverButtonProps {
  label: string
  activeCount?: number
  children: ReactNode
  panelWidth?: number | string
  /**
   * Render the menu inline instead of portalling to `document.body`. Required
   * inside a modal focus trap (e.g. the All Boards dialog) so the options stay
   * inside the trap and remain keyboard-reachable.
   */
  disablePortal?: boolean
  sx?: SxProps<Theme>
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

const OPTION_ITEM_SELECTOR = '[role="menuitemcheckbox"], [role="menuitemradio"]'

const isPageFocusable = (el: HTMLElement) => el.tabIndex >= 0 && !el.closest('[aria-hidden="true"]')

// eslint-disable-next-line react-refresh/only-export-components
export function filterSurfaceBg(theme: Theme): string {
  return theme.palette.mode === 'dark'
    ? alpha(theme.palette.common.white, 0.08)
    : alpha(theme.palette.text.primary, 0.05)
}

export default function FilterPopoverButton({
  label,
  activeCount = 0,
  children,
  panelWidth = 240,
  disablePortal = false,
  sx,
}: FilterPopoverButtonProps) {
  const menuId = useId()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const active = activeCount > 0
  const open = Boolean(anchorEl)

  // Menu semantics: focus enters the menu on open; Escape closes and returns
  // it to the trigger (the default body portal makes this essential — Tab
  // alone cannot reach a portalled menu from the trigger).
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLElement>(
          '[role="menuitemcheckbox"], [role="menuitemradio"], input, textarea',
        )
        ?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  return (
    <>
      <ButtonBase
        ref={buttonRef}
        aria-label={label}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        aria-expanded={open ? 'true' : undefined}
        onClick={(event) => {
          // Read currentTarget now — React nullifies it on the synthetic event
          // before a deferred state updater may run.
          const target = event.currentTarget
          setAnchorEl((current) => (current === target ? null : target))
        }}
        sx={[
          {
            height: 28,
            px: 1.25,
            borderRadius: 1.5,
            border: '1px solid',
            borderColor: active ? 'secondary.main' : 'divider',
            bgcolor: (theme) =>
              active ? alpha(theme.palette.secondary.main, 0.1) : filterSurfaceBg(theme),
            color: active ? 'secondary.main' : 'text.secondary',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            '&:hover': {
              bgcolor: (theme) =>
                active
                  ? alpha(theme.palette.secondary.main, 0.16)
                  : alpha(theme.palette.text.primary, 0.06),
            },
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
        ]}
      >
        <Typography variant="caption" sx={{ fontWeight: 400, lineHeight: 1 }}>
          {label}
        </Typography>
        {active ? (
          <Box
            component="span"
            sx={{
              minWidth: 16,
              height: 16,
              px: 0.5,
              borderRadius: 999,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              fontSize: '0.65rem',
              fontWeight: 700,
              lineHeight: 1,
            }}
          >
            {activeCount}
          </Box>
        ) : null}
        <ArrowDropDownIcon sx={{ fontSize: 16, color: 'inherit' }} />
      </ButtonBase>
      <Popper
        open={open}
        anchorEl={anchorEl}
        placement="bottom-start"
        disablePortal={disablePortal}
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      >
        <Paper sx={{ mt: 0.75, borderRadius: 2, minWidth: panelWidth, p: 1.25, boxShadow: 4 }}>
          <ClickAwayListener onClickAway={() => setAnchorEl(null)}>
            <Box
              id={menuId}
              role="menu"
              ref={menuRef}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.stopPropagation()
                  setAnchorEl(null)
                  buttonRef.current?.focus()
                } else if (event.key === 'Tab') {
                  // Options are arrow-key destinations, not Tab stops. From an
                  // option, Tab hops over intervening options to the next
                  // non-option control (an Expand button deeper in the tree);
                  // from any other control it moves natively. Either way it
                  // exits at the panel boundary, so an option-only menu closes
                  // on the first Tab.
                  const menuFocusables = menuRef.current
                    ? Array.from(
                        menuRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
                      ).filter(isPageFocusable)
                    : []
                  const focused = event.target as HTMLElement
                  const before = menuFocusables.filter(
                    (el) =>
                      (focused.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !==
                      0,
                  )
                  const after = menuFocusables.filter(
                    (el) =>
                      (focused.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !==
                      0,
                  )
                  if (focused.matches(OPTION_ITEM_SELECTOR)) {
                    const pool = event.shiftKey ? [...before].reverse() : after
                    const target = pool.find((el) => !el.matches(OPTION_ITEM_SELECTOR))
                    if (target) {
                      event.preventDefault()
                      target.focus()
                      return
                    }
                  } else if ((event.shiftKey ? before : after).length > 0) {
                    return
                  }
                  event.preventDefault()
                  setAnchorEl(null)
                  if (event.shiftKey) {
                    buttonRef.current?.focus()
                    return
                  }
                  // Resume the page's tab order after the trigger — a body
                  // portal would otherwise continue at the end of the DOM.
                  const focusables = Array.from(
                    document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
                  ).filter((el) => isPageFocusable(el) && !menuRef.current?.contains(el))
                  const index = buttonRef.current ? focusables.indexOf(buttonRef.current) : -1
                  ;(focusables[index + 1] ?? buttonRef.current)?.focus()
                }
              }}
            >
              {children}
            </Box>
          </ClickAwayListener>
        </Paper>
      </Popper>
    </>
  )
}
