import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type OpenSeadragon from 'openseadragon'
import { useViewerEdgeNav, type UseViewerEdgeNavOptions } from '../../src/components/ViewerEdgeNav'

interface HarnessProps {
  options: UseViewerEdgeNavOptions
  readyRef?: {
    current: ((viewer: OpenSeadragon.Viewer | null) => void) | null
  }
}

function Harness({ options, readyRef }: HarnessProps) {
  const nav = useViewerEdgeNav(options)
  const { onViewerReady } = nav
  useEffect(() => {
    if (!readyRef) return
    readyRef.current = onViewerReady
    return () => {
      readyRef.current = null
    }
  }, [onViewerReady, readyRef])
  return (
    <div data-testid="viewer-frame" onFocus={nav.onFocus} {...nav.frameHandlers}>
      {nav.overlay}
    </div>
  )
}

function options(overrides: Partial<UseViewerEdgeNavOptions> = {}): UseViewerEdgeNavOptions {
  return {
    canPrev: true,
    canNext: true,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useViewerEdgeNav', () => {
  it('renders named edge buttons, honours availability, and uses the default test id', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    render(<Harness options={options({ canPrev: false, onPrev, onNext })} />)

    expect(screen.getByTestId('viewer-nav-overlay')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous image' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(onPrev).not.toHaveBeenCalled()
    expect(onNext).toHaveBeenCalledOnce()
  })

  it('disables Next at the last image and does not navigate past the sequence end', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    render(<Harness options={options({ canPrev: true, canNext: false, onPrev, onNext })} />)

    expect(screen.getByRole('button', { name: 'Previous image' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }))
    expect(onPrev).toHaveBeenCalledOnce()
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(onNext).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(onPrev).toHaveBeenCalledTimes(2)
  })

  it('captures page arrow keys while respecting editable targets and active widgets', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    render(<Harness options={options({ onPrev, onNext })} />)

    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(onNext).toHaveBeenCalledOnce()
    expect(onPrev).toHaveBeenCalledOnce()

    const input = document.createElement('input')
    document.body.appendChild(input)
    const tablist = document.createElement('div')
    tablist.setAttribute('role', 'tablist')
    const tab = document.createElement('button')
    tablist.appendChild(tab)
    document.body.appendChild(tablist)
    try {
      fireEvent.keyDown(input, { key: 'ArrowRight' })
      fireEvent.keyDown(tab, { key: 'ArrowRight' })
      expect(onNext).toHaveBeenCalledOnce()
    } finally {
      input.remove()
      tablist.remove()
    }

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    try {
      fireEvent.keyDown(document.body, { key: 'ArrowRight' })
      expect(onNext).toHaveBeenCalledOnce()
    } finally {
      dialog.remove()
    }
  })

  it('does not install keyboard navigation or render an overlay when disabled', () => {
    const onNext = vi.fn()
    const addListener = vi.spyOn(document, 'addEventListener')
    const readyRef: HarnessProps['readyRef'] = { current: null }
    const { rerender } = render(
      <Harness options={options({ enabled: false, onNext })} readyRef={readyRef} />,
    )

    expect(screen.queryByTestId('viewer-nav-overlay')).not.toBeInTheDocument()
    expect(addListener).not.toHaveBeenCalledWith('keydown', expect.any(Function), true)
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(onNext).not.toHaveBeenCalled()

    const container = document.createElement('div')
    const addPointerListener = vi.spyOn(container, 'addEventListener')
    const viewer = {
      container,
      element: document.createElement('div'),
    } as OpenSeadragon.Viewer
    act(() => readyRef.current?.(viewer))
    expect(addPointerListener).toHaveBeenCalledWith('pointermove', expect.any(Function))
    fireEvent.pointerMove(container)
    expect(screen.queryByTestId('viewer-nav-overlay')).not.toBeInTheDocument()

    rerender(<Harness options={options({ enabled: true, onNext })} readyRef={readyRef} />)
    fireEvent.pointerMove(container)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '1' })
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(onNext).toHaveBeenCalledOnce()
  })

  it('hides and removes the buttons from tab order while suppressed', () => {
    const onNext = vi.fn()
    const initialOptions = options({ onNext })
    const { rerender } = render(<Harness options={initialOptions} />)
    const frame = screen.getByTestId('viewer-frame')
    const next = screen.getByRole('button', { name: 'Next image' })

    fireEvent.pointerEnter(frame)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '1' })
    rerender(<Harness options={{ ...initialOptions, suppressed: true }} />)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '0' })
    expect(next).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(onNext).toHaveBeenCalledOnce()

    rerender(<Harness options={initialOptions} />)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '1' })
  })

  it('holds visibility while a button is focused, then fades after focus leaves', () => {
    vi.useFakeTimers()
    render(<Harness options={options()} />)
    const nav = screen.getByTestId('viewer-nav-overlay')
    const next = screen.getByRole('button', { name: 'Next image' })

    fireEvent.focus(next)
    expect(nav).toHaveStyle({ opacity: '1' })
    act(() => vi.advanceTimersByTime(2500))
    expect(nav).toHaveStyle({ opacity: '1' })

    fireEvent.blur(next, { relatedTarget: document.body })
    act(() => vi.advanceTimersByTime(1999))
    expect(nav).toHaveStyle({ opacity: '1' })
    act(() => vi.advanceTimersByTime(1))
    expect(nav).toHaveStyle({ opacity: '0' })
  })

  it('tracks pointer activity on the OSD container and removes its listeners on detach', () => {
    vi.useFakeTimers()
    const readyRef: HarnessProps['readyRef'] = { current: null }
    render(<Harness options={options()} readyRef={readyRef} />)
    const container = document.createElement('div')
    const addListener = vi.spyOn(container, 'addEventListener')
    const removeListener = vi.spyOn(container, 'removeEventListener')
    const viewer = {
      container,
      element: document.createElement('div'),
    } as OpenSeadragon.Viewer

    act(() => readyRef.current?.(viewer))
    expect(addListener).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(addListener).toHaveBeenCalledWith('pointerdown', expect.any(Function))
    fireEvent.pointerMove(container)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '1' })

    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '0' })
    act(() => readyRef.current?.(null))
    expect(removeListener).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('pointerdown', expect.any(Function))
    fireEvent.pointerMove(container)
    expect(screen.getByTestId('viewer-nav-overlay')).toHaveStyle({ opacity: '0' })
  })

  it('cleans up the OSD listeners and hide timer when unmounted', () => {
    vi.useFakeTimers()
    const readyRef: HarnessProps['readyRef'] = { current: null }
    const { unmount } = render(<Harness options={options()} readyRef={readyRef} />)
    const container = document.createElement('div')
    const removeListener = vi.spyOn(container, 'removeEventListener')
    act(() =>
      readyRef.current?.({
        container,
        element: document.createElement('div'),
      } as OpenSeadragon.Viewer),
    )
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(removeListener).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(removeListener).toHaveBeenCalledWith('pointerdown', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
  })
})
