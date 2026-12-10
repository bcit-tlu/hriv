import { useCallback, useEffect, useRef, useState } from 'react'
import type { FocusEvent, FocusEventHandler, PointerEventHandler } from 'react'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import { alpha, type Theme } from '@mui/material/styles'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import type OpenSeadragon from 'openseadragon'

const NAV_HIDE_DELAY_MS = 2000

const navEdgeButton = {
  position: 'absolute',
  top: '50%',
  transform: 'translateY(-50%)',
  zIndex: 30,
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  '&:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.75) },
  '&.Mui-disabled': {
    color: (theme: Theme) => alpha(theme.palette.common.white, 0.4),
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.35),
  },
} as const

export interface UseViewerEdgeNavOptions {
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
  enabled?: boolean
  suppressed?: boolean
  testId?: string
}

export interface ViewerEdgeNavFrameHandlers {
  onPointerEnter: PointerEventHandler<HTMLElement>
  onPointerMove: PointerEventHandler<HTMLElement>
  onPointerDown: PointerEventHandler<HTMLElement>
  onPointerLeave: PointerEventHandler<HTMLElement>
}

export interface ViewerEdgeNavProps {
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
  visible: boolean
  suppressed?: boolean
  testId?: string
  onFocusCapture?: FocusEventHandler<HTMLElement>
  onBlurCapture?: FocusEventHandler<HTMLElement>
}

export function ViewerEdgeNav({
  canPrev,
  canNext,
  onPrev,
  onNext,
  visible,
  suppressed = false,
  testId = 'viewer-nav-overlay',
  onFocusCapture,
  onBlurCapture,
}: ViewerEdgeNavProps) {
  const navShown = visible && !suppressed

  return (
    <Box
      data-testid={testId}
      data-hriv-canvas-ui
      style={{ opacity: navShown ? 1 : 0 }}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        transition: 'opacity 0.25s ease',
      }}
    >
      <IconButton
        onClick={onPrev}
        disabled={!canPrev}
        aria-label="Previous image"
        tabIndex={suppressed ? -1 : 0}
        style={{ pointerEvents: navShown ? 'auto' : 'none' }}
        sx={{ ...navEdgeButton, left: 8 }}
      >
        <ChevronLeftIcon sx={{ fontSize: 52.5 }} />
      </IconButton>
      <IconButton
        onClick={onNext}
        disabled={!canNext}
        aria-label="Next image"
        tabIndex={suppressed ? -1 : 0}
        style={{ pointerEvents: navShown ? 'auto' : 'none' }}
        sx={{ ...navEdgeButton, right: 8 }}
      >
        <ChevronRightIcon sx={{ fontSize: 52.5 }} />
      </IconButton>
    </Box>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'),
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- Keep the shared overlay and its hook together.
export function useViewerEdgeNav({
  canPrev,
  canNext,
  onPrev,
  onNext,
  enabled = true,
  suppressed = false,
  testId = 'viewer-nav-overlay',
}: UseViewerEdgeNavOptions) {
  const [navVisible, setNavVisible] = useState(false)
  const navHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const navFocusedRef = useRef(false)
  const viewerCleanupRef = useRef<(() => void) | null>(null)
  const enabledRef = useRef(enabled)

  const cancelNavHide = useCallback(() => {
    if (navHideTimer.current) clearTimeout(navHideTimer.current)
    navHideTimer.current = null
  }, [])

  const scheduleNavHide = useCallback(() => {
    cancelNavHide()
    navHideTimer.current = setTimeout(() => {
      navHideTimer.current = null
      setNavVisible(false)
    }, NAV_HIDE_DELAY_MS)
  }, [cancelNavHide])

  useEffect(() => {
    enabledRef.current = enabled
    if (!enabled) {
      navFocusedRef.current = false
      cancelNavHide()
      return
    }
    if (navVisible && !navFocusedRef.current) scheduleNavHide()
  }, [cancelNavHide, enabled, navVisible, scheduleNavHide])

  const showNav = useCallback(() => {
    if (!enabledRef.current) return
    setNavVisible(true)
    if (!navFocusedRef.current) scheduleNavHide()
  }, [scheduleNavHide])

  const hideNav = useCallback(() => {
    if (!enabledRef.current || navFocusedRef.current) return
    cancelNavHide()
    setNavVisible(false)
  }, [cancelNavHide])

  const holdNavForFocus = useCallback(() => {
    if (!enabledRef.current) return
    navFocusedRef.current = true
    cancelNavHide()
    setNavVisible(true)
  }, [cancelNavHide])

  const releaseNavForBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        navFocusedRef.current = false
        scheduleNavHide()
      }
    },
    [scheduleNavHide],
  )

  const onViewerReady = useCallback(
    (viewer: OpenSeadragon.Viewer | null) => {
      viewerCleanupRef.current?.()
      viewerCleanupRef.current = null
      if (!viewer) return

      navFocusedRef.current = false
      if (enabledRef.current) scheduleNavHide()

      const { container } = viewer
      container.addEventListener('pointermove', showNav)
      container.addEventListener('pointerdown', showNav)
      viewerCleanupRef.current = () => {
        container.removeEventListener('pointermove', showNav)
        container.removeEventListener('pointerdown', showNav)
      }
    },
    [scheduleNavHide, showNav],
  )

  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (isEditableTarget(event.target)) return
      const target = event.target
      if (
        (target instanceof Element &&
          target.closest(
            '[data-viewer-arrow-keys="local"], .MuiModal-root, [role="dialog"], [role="menu"], [role="listbox"], [role="tablist"], [role="tree"], [role="radiogroup"], [role="slider"], [role="spinbutton"]',
          )) ||
        document.querySelector('.MuiModal-root, [role="dialog"], [role="menu"], [role="listbox"]')
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'ArrowRight') {
        if (canNext) onNext()
      } else if (canPrev) {
        onPrev()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [canNext, canPrev, enabled, onNext, onPrev])

  useEffect(
    () => () => {
      viewerCleanupRef.current?.()
      cancelNavHide()
    },
    [cancelNavHide],
  )

  const frameHandlers: ViewerEdgeNavFrameHandlers = {
    onPointerEnter: showNav,
    onPointerMove: showNav,
    onPointerDown: showNav,
    onPointerLeave: hideNav,
  }

  return {
    overlay: enabled ? (
      <ViewerEdgeNav
        canPrev={canPrev}
        canNext={canNext}
        onPrev={onPrev}
        onNext={onNext}
        visible={navVisible}
        suppressed={suppressed}
        testId={testId}
        onFocusCapture={holdNavForFocus}
        onBlurCapture={releaseNavForBlur}
      />
    ) : null,
    onViewerReady,
    frameHandlers,
    onFocus: showNav,
  }
}
