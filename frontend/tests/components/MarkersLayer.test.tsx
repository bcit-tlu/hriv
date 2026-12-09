import { act, fireEvent, render, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { alpha, createTheme, ThemeProvider } from '@mui/material/styles'
import type OpenSeadragon from 'openseadragon'
import MarkersLayer, { type Marker } from '../../src/components/MarkersLayer'
import { MARKER_FIXTURE } from '../../src/components/markerFixtures'

function fakeViewer() {
  const container = document.createElement('div')
  const handlers = new Map<string, () => void>()
  const viewport = {
    getFlip: vi.fn(() => false),
    getZoom: vi.fn(() => 2.5),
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
// jsdom has no layout: give the container a client box and cards a size.
function mountViewer(v: ReturnType<typeof fakeViewer>, width = 800, height = 600) {
  Object.defineProperty(v.container, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(v.container, 'clientHeight', { value: height, configurable: true })
}
function cardOf(v: ReturnType<typeof fakeViewer>, id = 7) {
  return v.container.querySelector<HTMLElement>(`[data-callout-id="${id}"]`)
}
const POSITION_EVENTS = ['animation', 'open', 'resize', 'rotate', 'flip', 'zoom']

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
    expect(
      within(v.container).getByRole('button', { name: 'View Marker: Rose window' }),
    ).toHaveStyle({
      boxShadow: `0 1px 4px ${alpha(theme.palette.common.black, 1 / 3)}`,
    })
  })
  it('mirrors marker anchors on flip, resize, and back without mirroring their contents', () => {
    const v = fakeViewer()
    mountViewer(v)
    Object.defineProperty(v.container, 'clientWidth', { value: 1000, configurable: true })
    render(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />)
    const button = within(v.container).getByRole('button', { name: 'View Marker: Rose window' })
    const anchor = button.parentElement!
    expect(anchor.style.left).toBe('120px')
    v.viewport.getFlip.mockReturnValue(true)
    act(() => v.handlers.get('flip')?.())
    expect(anchor.style.left).toBe('880px')
    Object.defineProperty(v.container, 'clientWidth', { value: 1200, configurable: true })
    act(() => v.handlers.get('resize')?.())
    expect(anchor.style.left).toBe('1080px')
    expect(anchor.style.top).toBe('90px')
    expect(anchor.style.transform).toBe('')
    expect(button.style.width).toBe('27px')
    v.viewport.getFlip.mockReturnValue(false)
    act(() => v.handlers.get('flip')?.())
    expect(anchor.style.left).toBe('120px')
  })
  it('portals constant CSS-pixel upright markers, reprojects each viewport event, and cleans up', () => {
    const v = fakeViewer()
    mountViewer(v)
    const { container, unmount } = render(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} />,
    )
    container.appendChild(v.container)
    const button = within(v.container).getByRole('button', { name: 'View Marker: Rose window' })
    const anchor = button.parentElement!
    expect(anchor).toHaveStyle({ left: '120px', top: '90px', width: '0px' })
    expect(button).toHaveStyle({ width: '27px', height: '27px' })
    expect(button).toHaveStyle({
      borderRadius: '50%',
      boxShadow: `0 1px 4px ${alpha(createTheme().palette.common.black, 1 / 3)}`,
    })
    expect(within(button).getByTestId('RoomIcon')).toBeTruthy()
    expect(within(v.container).getByText('Rose window')).toBeTruthy()
    expect(anchor.style.transform).toBe('')
    v.viewport.pixelFromPoint.mockReturnValue({ x: 300, y: 210 })
    for (const name of POSITION_EVENTS) {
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
    expect(v.handlers.get('animation-finish')).toBeTypeOf('function')
    expect(v.viewport.pixelFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 0.46, y: 0.29 }),
      true,
    )
    unmount()
    expect(v.instance.removeHandler).toHaveBeenCalledTimes(7)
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
  ])(
    'shows pin=%s and mounts the open card only when %s labels can show',
    (markerVisible, labelVisible) => {
      const v = fakeViewer()
      mountViewer(v)
      render(
        <MarkersLayer
          viewer={v.instance}
          items={[{ ...MARKER_FIXTURE, markerVisible, labelVisible }]}
          openCardId={7}
        />,
      )
      expect(!!within(v.container).queryByRole('button', { name: /View Marker/ })).toBe(
        markerVisible,
      )
      expect(!!within(v.container).queryByText('Rose window')).toBe(markerVisible && labelVisible)
    },
  )
  it('mounts the card only while its Marker is the open card, at any zoom', () => {
    const v = fakeViewer()
    mountViewer(v)
    const rendered = render(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />)
    // No intent yet — at rest (even at the saved zoom) there is no card.
    expect(cardOf(v)).toBeNull()
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} />)
    const card = cardOf(v)!
    expect(card.style.opacity).toBe('1')
    // Panning repositions — and zoom level plays no part in visibility.
    v.viewport.pixelFromPoint.mockReturnValue({ x: 300, y: 210 })
    v.viewport.getZoom.mockReturnValue(10)
    act(() => v.handlers.get('animation')?.())
    expect(card.style.opacity).toBe('1')
    expect(card.style.left).toBe('369.5px') // 300 + 13.5 + 56
    act(() => v.handlers.get('zoom')?.())
    expect(card.style.opacity).toBe('1')
    // Closing unmounts the card and its tether.
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} />)
    expect(cardOf(v)).toBeNull()
  })
  it('switches the mounted card when openCardId changes', () => {
    const v = fakeViewer()
    mountViewer(v)
    const b: Marker = { ...MARKER_FIXTURE, id: 8, title: 'Stone columns' }
    v.viewport.pixelFromPoint.mockImplementation((point: { x: number }) =>
      point.x === MARKER_FIXTURE.x ? { x: 120, y: 90 } : { x: 400, y: 300 },
    )
    const rendered = render(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE, b]} openCardId={7} />,
    )
    expect(cardOf(v, 7)).not.toBeNull()
    expect(cardOf(v, 8)).toBeNull()
    rendered.rerender(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE, b]} openCardId={8} />,
    )
    expect(cardOf(v, 7)).toBeNull()
    expect(cardOf(v, 8)).not.toBeNull()
  })
  it('never reveals a card for a labels-off Marker — not even as the open card', () => {
    const v = fakeViewer()
    mountViewer(v)
    const item = { ...MARKER_FIXTURE, labelVisible: false }
    const rendered = render(
      <MarkersLayer viewer={v.instance} items={[item]} openCardId={7} selectedId={7} />,
    )
    expect(cardOf(v)).toBeNull()
    const pin = within(v.container).getByRole('button', { name: /View Marker/ })
    fireEvent.mouseEnter(pin)
    expect(cardOf(v)).toBeNull()
    fireEvent.focus(pin)
    expect(cardOf(v)).toBeNull()
    rendered.rerender(
      <MarkersLayer viewer={v.instance} items={[item]} openCardId={7} selectedId={7} />,
    )
    expect(cardOf(v)).toBeNull()
  })
  it('hides Edit for read-only markers and in full page; the star reports back', () => {
    const v = fakeViewer()
    mountViewer(v)
    const readOnly: Marker = {
      ...MARKER_FIXTURE,
      favourite: false,
      permissions: { can_edit: false, can_delete: false },
    }
    const edit = vi.fn()
    const favourite = vi.fn()
    const rendered = render(
      <MarkersLayer
        viewer={v.instance}
        items={[readOnly]}
        openCardId={7}
        onEdit={edit}
        onToggleFavourite={favourite}
      />,
    )
    expect(within(v.container).queryByRole('button', { name: 'Edit Rose window' })).toBeNull()
    const star = within(v.container).getByRole('button', { name: 'Favourite' })
    expect(star).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(star)
    expect(favourite).toHaveBeenCalledWith(readOnly)
    rendered.rerender(
      <MarkersLayer
        viewer={v.instance}
        items={[MARKER_FIXTURE]}
        openCardId={7}
        fullPage
        onEdit={edit}
        onToggleFavourite={favourite}
      />,
    )
    expect(within(v.container).queryByRole('button', { name: 'Edit Rose window' })).toBeNull()
    rendered.rerender(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} onEdit={edit} />,
    )
    fireEvent.click(within(v.container).getByRole('button', { name: 'Edit Rose window' }))
    expect(edit).toHaveBeenCalledWith(MARKER_FIXTURE)
  })
  it('draws a tether only for shown cards', () => {
    const v = fakeViewer()
    mountViewer(v)
    const hidden: Marker = { ...MARKER_FIXTURE, id: 8, title: 'Hidden', labelVisible: false }
    render(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE, hidden]} openCardId={7} />)
    const lines = [...v.container.querySelectorAll('line')]
    expect(lines).toHaveLength(2) // halo + foreground for the shown card only
    const card = cardOf(v)!
    const corner = {
      x: Number.parseFloat(card.style.left),
      y: Number.parseFloat(card.style.top) + card.offsetHeight,
    }
    const line = lines.find((el) => el.getAttribute('stroke') === '#fff')!
    expect(Number(line.getAttribute('x2'))).toBeCloseTo(corner.x)
    expect(Number(line.getAttribute('y2'))).toBeCloseTo(corner.y)
    expect(line.style.display).toBe('')
    // With the pin outside the bounds the tether hides with its card.
    v.viewport.pixelFromPoint.mockReturnValue({ x: 120, y: -40 })
    act(() => v.handlers.get('animation')?.())
    expect(line.style.display).toBe('none')
  })
  it('falls back toward the left when the card would clip the right edge', () => {
    const v = fakeViewer()
    mountViewer(v, 600, 600)
    v.viewport.pixelFromPoint.mockReturnValue({ x: 560, y: 300 })
    render(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} />)
    const card = cardOf(v)!
    // jsdom has no layout — give the card a real size so the right slot clips.
    Object.defineProperty(card, 'offsetWidth', { value: 160, configurable: true })
    Object.defineProperty(card, 'offsetHeight', { value: 60, configurable: true })
    act(() => v.handlers.get('resize')?.())
    // Top-right would end at 560+69.5+160 > 600 → mirrored to top-left.
    expect(card.style.left).toBe('330.5px') // 560 - 13.5 - 56 - 160
    expect(card.style.top).toBe('170.5px') // 300 - 13.5 - 56 - 60
  })
  it('always shows a title-only draft card', () => {
    const v = fakeViewer()
    mountViewer(v)
    const draft: Marker = { x: 0.4, y: 0.4, zoom: 2.5, rotation: 0, id: -1, title: 'New Marker' }
    v.viewport.getZoom.mockReturnValue(100)
    render(<MarkersLayer viewer={v.instance} items={[draft]} />)
    const card = cardOf(v, -1)!
    expect(card.style.opacity).toBe('1')
    expect(within(card).getByText('New Marker')).toBeTruthy()
    expect(within(card).queryByRole('button')).toBeNull()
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
      const button = within(v.container).getByRole('button', { name: 'View Marker: Rose window' })
      expect(button).toHaveStyle({ color: pin })
    }
  })
  it('disables the card buttons for the marker under edit', () => {
    const v = fakeViewer()
    mountViewer(v)
    render(
      <MarkersLayer
        viewer={v.instance}
        items={[MARKER_FIXTURE]}
        openCardId={7}
        onEdit={vi.fn()}
        onToggleFavourite={vi.fn()}
        favouriteDisabledId={7}
      />,
    )
    const card = cardOf(v)!
    expect(within(card).getByRole('button', { name: 'Favourite' })).toBeDisabled()
    expect(within(card).getByRole('button', { name: 'Edit Rose window' })).toBeDisabled()
  })
  it('mounts no cards or tethers while cardsHidden is on, and restores them after', () => {
    const v = fakeViewer()
    mountViewer(v)
    const rendered = render(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} cardsHidden />,
    )
    // Pins keep rendering — only the card layer is suppressed.
    expect(within(v.container).getByRole('button', { name: 'View Marker: Rose window' }))
    expect(cardOf(v)).toBeNull()
    expect(v.container.querySelectorAll('line')).toHaveLength(0)
    rendered.rerender(<MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} />)
    const card = cardOf(v)!
    expect(card).not.toBeNull()
    act(() => v.handlers.get('animation')?.())
    expect(v.container.querySelectorAll('line').length).toBeGreaterThan(0)
    // Toggling back off unmounts again.
    rendered.rerender(
      <MarkersLayer viewer={v.instance} items={[MARKER_FIXTURE]} openCardId={7} cardsHidden />,
    )
    expect(cardOf(v)).toBeNull()
    expect(v.container.querySelectorAll('line')).toHaveLength(0)
    expect(card.isConnected).toBe(false)
  })
  it('renders an empty layer for no Markers', () => {
    const v = fakeViewer()
    render(<MarkersLayer viewer={v.instance} items={[]} />)
    expect(within(v.container).queryByRole('button')).toBeNull()
  })
})
