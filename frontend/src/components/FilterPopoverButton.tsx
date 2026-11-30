import { useId, useRef, useState } from 'react'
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
  sx?: SxProps<Theme>
}

const FOCUSABLE = 'input, button, select, textarea, [tabindex]'
const focusables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.hasAttribute('disabled'),
  )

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
  sx,
}: FilterPopoverButtonProps) {
  const menuId = useId()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  // Keyboard opens move focus into the panel: it is portaled, so Tab from the
  // trigger never reaches it (and inside a Dialog the focus trap loops first).
  const focusOnOpen = useRef(false)
  const active = activeCount > 0
  const open = Boolean(anchorEl)
  const closeToTrigger = () => {
    setAnchorEl(null)
    triggerRef.current?.focus()
  }

  return (
    <>
      <ButtonBase
        ref={triggerRef}
        aria-label={label}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        aria-expanded={open ? 'true' : undefined}
        onClick={(event) => {
          // detail 0: activated with Enter/Space rather than a pointer.
          focusOnOpen.current = event.detail === 0
          const trigger = event.currentTarget
          setAnchorEl((current) => (current === trigger ? null : trigger))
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
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      >
        <Paper sx={{ mt: 0.75, borderRadius: 2, minWidth: panelWidth, p: 1.25, boxShadow: 4 }}>
          <ClickAwayListener onClickAway={() => setAnchorEl(null)}>
            <Box
              id={menuId}
              role="menu"
              ref={(node: HTMLElement | null) => {
                if (!node || !focusOnOpen.current) return
                focusOnOpen.current = false
                const target =
                  node.querySelector<HTMLElement>('[aria-checked="true"]') ?? focusables(node)[0]
                if (!target) return
                // preventScroll: the Popper isn't positioned yet. Once it is, bring
                // the target into view inside a capped, scrolling option list.
                target.focus({ preventScroll: true })
                requestAnimationFrame(() => target.scrollIntoView?.({ block: 'nearest' }))
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  // Close only the panel — not an enclosing Dialog.
                  event.stopPropagation()
                  closeToTrigger()
                } else if (event.key === 'Tab') {
                  // Tab moves between the panel's controls (search field, options);
                  // only Tab past either end leaves it. Forward: back on the trigger,
                  // the browser's Tab moves on from there. Backward: stop on the trigger.
                  // By document position, so a focused element outside the tab order
                  // (a clicked radio input) still finds its neighbours.
                  const current = document.activeElement
                  const side = event.shiftKey
                    ? Node.DOCUMENT_POSITION_PRECEDING
                    : Node.DOCUMENT_POSITION_FOLLOWING
                  const hasNext =
                    current != null &&
                    focusables(event.currentTarget).some(
                      (el) => el !== current && current.compareDocumentPosition(el) & side,
                    )
                  if (!hasNext) {
                    if (event.shiftKey) event.preventDefault()
                    closeToTrigger()
                  }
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
