import { act, fireEvent, render, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { alpha, createTheme, ThemeProvider } from '@mui/material/styles'
import type OpenSeadragon from 'openseadragon'
import MarkersLayer from '../../src/components/MarkersLayer'
import { MARKER_FIXTURE } from '../../src/components/markerFixtures'

function fakeViewer() {
  const container = document.createElement('div')
  const handlers = new Map<string, () => void>()
  const viewport = {
    getFlip: vi.fn(() => false),
    pixelFromPoint: vi.fn(() => ({ x: 120, y: 90 })),
    setRotation: vi.fn(),
    panTo: vi.fn(),
    zoomTo: vi.fn(),
  }
  const instance = {
    canvas: container,
    container,
    viewport,
    addHandler: vi.fn((event: string, handler: () => void) => handlers.set(event, handler)),
    removeHandler: vi.fn(),
  }
  return { instance: instance as unknown as OpenSeadragon.Viewer, viewport, container, handlers }
}
describe('MarkersLayer', () => {
  it.each(['light', 'dark'] as const)('derives its shadow from the %s theme palette', (mode) => {
    const v = fakeViewer()
    const theme = createTheme({ palette: { mode, common: { black: '#123456' } } })
    const rendered = render(
      <ThemeProvider theme={theme}>
        <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />
      </ThemeProvider>,
    )
    rendered.container.appendChild(v.container)
    expect(within(v.container).getByRole('button')).toHaveStyle({
      boxShadow: `0 1px 4px ${alpha(theme.palette.common.black, 1 / 3)}`,
    })
  })
  it('mirrors marker and title anchors on flip, resize, and back without mirroring their contents', () => {
    const v = fakeViewer()
    Object.defineProperty(v.container, 'clientWidth', { value: 1000, configurable: true })
    render(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />)
    const button = within(v.container).getByRole('button')
    const anchor = button.parentElement!
    const label = within(v.container).getByText('Rose window')
    expect(label.parentElement).toBe(anchor)
    expect(anchor.style.left).toBe('120px')
    v.viewport.getFlip.mockReturnValue(true)
    act(() => v.handlers.get('flip')?.())
    expect(anchor.style.left).toBe('880px')
    Object.defineProperty(v.container, 'clientWidth', { value: 1200 })
    act(() => v.handlers.get('resize')?.())
    expect(anchor.style.left).toBe('1080px')
    expect(anchor.style.top).toBe('90px')
    expect(anchor.style.transform).toBe('')
    expect(button.style.width).toBe('27px')
    v.viewport.getFlip.mockReturnValue(false)
    act(() => v.handlers.get('flip')?.())
    expect(anchor.style.left).toBe('120px')
  })
  it('portals constant CSS-pixel upright markers and labels, reprojects each viewport event, and cleans up', () => {
    const v = fakeViewer()
    const { container, unmount } = render(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />,
    )
    container.appendChild(v.container)
    const button = within(v.container).getByRole('button')
    const anchor = button.parentElement!
    const label = within(v.container).getByText('Rose window')
    expect(anchor).toHaveStyle({ left: '120px', top: '90px', width: '0px' })
    expect(button).toHaveStyle({ width: '27px', height: '27px' })
    expect(button).toHaveStyle({
      borderRadius: '50%',
      boxShadow: `0 1px 4px ${alpha(createTheme().palette.common.black, 1 / 3)}`,
    })
    expect(within(button).getByTestId('RoomIcon')).toBeTruthy()
    expect(label.style.font).toContain('13px')
    expect(anchor.style.transform).toBe('')
    v.viewport.pixelFromPoint.mockReturnValue({ x: 300, y: 210 })
    for (const name of ['animation', 'animation-finish', 'open', 'resize', 'rotate', 'flip']) {
      const position = v.handlers.get(name)
      expect(position).toBeTypeOf('function')
      act(() => {
        position?.()
      })
      expect(v.viewport.pixelFromPoint).toHaveReturnedWith({ x: 300, y: 210 })
      expect(anchor.style.left).toBe('300px')
      expect(anchor.style.top).toBe('210px')
      expect(button).toHaveStyle({ width: '27px', height: '27px' })
    }
    expect(v.viewport.pixelFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 0.46, y: 0.29 }),
      true,
    )
    unmount()
    expect(v.instance.removeHandler).toHaveBeenCalledTimes(6)
    expect(v.container).toBeEmptyDOMElement()
  })
  it('smoothly restores the entire viewport, reports selection and highlights it', () => {
    const v = fakeViewer()
    const select = vi.fn()
    render(
      <MarkersLayer
        viewer={v.instance}
        items={[MARKER_FIXTURE]}
        selectedId={7}
        onSelect={select}
      />,
    )
    const marker = within(v.container).getByRole('button', { name: 'View Marker: Rose window' })
    fireEvent.click(marker)
    expect(v.viewport.panTo).toHaveBeenCalledWith(
      expect.objectContaining({ x: 0.46, y: 0.29 }),
      false,
    )
    expect(v.viewport.zoomTo).toHaveBeenCalledWith(2.5, undefined, false)
    expect(v.viewport.setRotation).toHaveBeenCalledWith(0, false)
    expect(marker).toHaveAttribute('aria-pressed', 'true')
    expect(select).toHaveBeenCalledWith(MARKER_FIXTURE)
  })
  it.each([
    [false, true],
    [true, false],
    [false, false],
    [true, true],
  ])('shows marker=%s directly and gates label=%s behind it', (markerVisible, labelVisible) => {
    const v = fakeViewer()
    render(
      <MarkersLayer
        viewer={v.instance}
        items={[{ ...MARKER_FIXTURE, markerVisible, labelVisible }]}
      />,
    )
    expect(!!within(v.container).queryByRole('button')).toBe(markerVisible)
    expect(!!within(v.container).queryByText('Rose window')).toBe(markerVisible && labelVisible)
  })
  it('names a pin while selected, focused, hovered or keyboard-focused despite its preference', () => {
    const v = fakeViewer()
    const item = { ...MARKER_FIXTURE, labelVisible: false }
    const rendered = render(<MarkersLayer viewer={v.instance} items={[item]} />)
    expect(within(v.container).queryByText('Rose window')).toBeNull()
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[item]} selectedId={7} />)
    expect(within(v.container).getByText('Rose window')).toBeTruthy()
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[item]} focusId={7} />)
    expect(within(v.container).getByText('Rose window')).toBeTruthy()
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[item]} />)
    expect(within(v.container).queryByText('Rose window')).toBeNull()
    const pin = within(v.container).getByRole('button')
    fireEvent.mouseEnter(pin)
    expect(within(v.container).getByText('Rose window')).toBeTruthy()
    fireEvent.mouseLeave(pin)
    expect(within(v.container).queryByText('Rose window')).toBeNull()
    fireEvent.focus(pin)
    expect(within(v.container).getByText('Rose window')).toBeTruthy()
    fireEvent.blur(pin)
    expect(within(v.container).queryByText('Rose window')).toBeNull()
  })
  it.each([
    ['mine', '#1565C0'],
    ['instructor', '#D97706'],
    ['public', '#546E7A'],
    [null, '#546E7A'],
  ] as const)('colours the %s pin %s in both modes', (source, pin) => {
    for (const mode of ['light', 'dark'] as const) {
      const v = fakeViewer()
      const theme = createTheme({ palette: { mode } })
      const rendered = render(
        <ThemeProvider theme={theme}>
          <MarkersLayer
            viewer={v.instance}
            items={[{ ...MARKER_FIXTURE, source }]}
            selectedId={7}
          />
        </ThemeProvider>,
      )
      // jsdom 31+ returns an empty computed style for detached elements, so
      // the fake viewer container must live inside the rendered tree.
      rendered.container.appendChild(v.container)
      const button = within(v.container).getByRole('button')
      expect(button).toHaveStyle({ color: pin })
      // The selected label carries the same provenance colour.
      expect(within(v.container).getByText('Rose window')).toHaveStyle({
        backgroundColor: pin,
      })
    }
  })
  it('renders an empty layer for no Markers', () => {
    const v = fakeViewer()
    render(<MarkersLayer viewer={v.instance} items={[]} />)
    expect(within(v.container).queryByRole('button')).toBeNull()
  })
})
