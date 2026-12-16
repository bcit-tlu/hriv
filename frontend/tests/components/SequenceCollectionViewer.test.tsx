/**
 * Tests for SequenceCollectionViewer (#1416).
 *
 * ImageViewer is mocked at the component boundary so tests can assert the
 * read-only prop set and drive `onError`/`onTileSourceRenewed` directly.
 * Member reorder/add/remove live in CollectionManageDialog (#1566) — its
 * test file carries the drag-end coverage this file used to host.
 */

import type { ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react'

import * as api from '../../src/api'
import type { Collection, ImageItem } from '../../src/types'
import {
  makeApiCollectionSummary,
  makeCollection,
  makeCollectionSummary,
  makeImage,
} from '../helpers/fixtures'
import MyCollectionsDrawer from '../../src/components/MyCollectionsDrawer'
import SequenceCollectionViewer, {
  type SequenceCollectionViewerProps,
} from '../../src/components/SequenceCollectionViewer'
import {
  resetPinnedDrawerStateForTests,
  usePinnedDrawerState,
} from '../../src/usePinnedDrawerState'
import { resetViewerPanelPrefsForTests, useViewerPanelState } from '../../src/useViewerPanelState'
import type { CanvasDraftHandle } from '../../src/useCanvasAnnotations'

// ── ImageViewer mock — records the latest props ─────────────────────────
// The mock wires a real ViewerSidePanel + useViewerPanelState so the panel's
// open/tab laziness (details mount only when shown) matches production.
let lastViewerProps: Record<string, unknown> | null = null
vi.mock('../../src/components/ImageViewer', async () => {
  const { useState } = await import('react')
  const { default: ViewerSidePanel, ViewerPanelToggle } =
    await import('../../src/components/ViewerSidePanel')
  const { useViewerPanelState } = await import('../../src/useViewerPanelState')
  function MockImageViewer(props: Record<string, unknown>) {
    // The real ImageViewer tracks canvas edit mode internally and disables
    // its panel trigger; the mock mirrors that by observing the callback.
    const [editActive, setEditActive] = useState(false)
    // A real (non-null) user id so open state AND tab persist like they do
    // for signed-in users — storage is cleared per test.
    const panel = useViewerPanelState(0, true, props.panelDrawerName as string | undefined)
    lastViewerProps = {
      ...props,
      onCanvasEditModeChange: (active: boolean) => {
        setEditActive(active)
        ;(props.onCanvasEditModeChange as ((active: boolean) => void) | undefined)?.(active)
      },
    }
    const panelEnabled = Boolean(props.sidePanelEnabled || props.markersEnabled)
    return (
      // The info-drawer card portals into `.openseadragon-container` —
      // carry the class so the portal lands inside this stub.
      <div
        className="openseadragon-container"
        data-testid="image-viewer"
        data-image-id={String(props.imageId)}
      >
        {props.viewportControl as ReactNode}
        {props.viewportControlLeft as ReactNode}
        {props.viewportOverlay as ReactNode}
        {panelEnabled && (
          <>
            {!panel.open && (
              <ViewerPanelToggle
                open={false}
                onToggle={() => panel.setOpen(true)}
                panelId="mock-panel"
                disabled={editActive}
              />
            )}
            <ViewerSidePanel
              panelId="mock-panel"
              open={panel.open}
              tab={panel.tab}
              markersTab={Boolean(props.markersEnabled)}
              disabled={editActive}
              onTabChange={panel.setTab}
              onClose={() => panel.setOpen(false)}
              onShareView={props.onShareView as (() => void) | undefined}
              linksActions={props.sidePanelLinks as ReactNode}
              linksHint={props.sidePanelLinksHint as ReactNode}
              linksMembership={props.sidePanelLinksMembership as ReactNode}
              details={props.sidePanelDetails as ReactNode}
              detailsActions={props.sidePanelDetailsActions as ReactNode}
              onEditDetails={props.onSidePanelEditDetails as (() => void) | undefined}
              markers={<p>No Markers on this image.</p>}
            />
          </>
        )}
      </div>
    )
  }
  return { default: MockImageViewer }
})

// Source info is lazy-fetched when the details drawer opens (#1862);
// updateImage is the annotation/overlay write path (#1863).
vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchImageSourceInfo: vi.fn(),
    fetchImageCollections: vi.fn(),
    updateImage: vi.fn(),
  }
})
const fetchImageSourceInfoMock = vi.mocked(api.fetchImageSourceInfo)
const fetchImageCollectionsMock = vi.mocked(api.fetchImageCollections)
const updateImageMock = vi.mocked(api.updateImage)

function images(count: number): ImageItem[] {
  return Array.from({ length: count }, (_, i) =>
    makeImage({ id: 100 + i, name: `Slice ${i + 1}`, sortOrder: i }),
  )
}

function seqCollection(overrides: Partial<Collection> = {}): Collection {
  return makeCollection({
    type: 'sequence',
    images: images(3),
    ...overrides,
  })
}

function renderViewer(overrides: Partial<SequenceCollectionViewerProps> = {}) {
  const props: SequenceCollectionViewerProps = {
    collection: seqCollection(),
    itemId: null,
    onSelectItem: vi.fn(),
    onOpenImage: vi.fn(),
    onImageRenewed: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  }
  return { ...render(<SequenceCollectionViewer {...props} />), props }
}

beforeEach(() => {
  lastViewerProps = null
  fetchImageSourceInfoMock.mockReset()
  // The details tab mounts its source-info fetch on show — resolve empty by
  // default; tests that assert rows set their own payload.
  fetchImageSourceInfoMock.mockResolvedValue({
    originalFilename: null,
    fileType: null,
    uploadedByName: null,
  })
  fetchImageCollectionsMock.mockReset()
  // The Links tab's membership list lazy-fetches per member — empty by
  // default; membership tests set their own rows.
  fetchImageCollectionsMock.mockResolvedValue([])
  updateImageMock.mockReset()
  // Viewer drawers persist their open state in localStorage now — keep the
  // runs hermetic.
  localStorage.clear()
  resetPinnedDrawerStateForTests()
  resetViewerPanelPrefsForTests()
})

describe('SequenceCollectionViewer', () => {
  it.each([false, true])(
    'delegates the feature-gated Marker card/form flow to ImageViewer, enabled=%s',
    (markersEnabled) => {
      renderViewer({ markersEnabled })
      expect(lastViewerProps?.markersEnabled).toBe(markersEnabled)
      expect(lastViewerProps?.imageId).toBe(100)
      expect(screen.queryByRole('dialog', { name: 'Edit Marker' })).toBeNull()
    },
  )
  it('keeps sequence arrows inside the viewer so they ride the resized image edge', () => {
    renderViewer({ markersEnabled: true })
    // The overlay lives inside the viewer container — its `inset: 0` right
    // edge IS the image area's edge, so the chevrons follow the drawer's
    // width transition in lockstep instead of snapping on a width callback.
    const nav = within(screen.getByTestId('image-viewer')).getByTestId('sequence-nav-overlay')
    expect(nav).toHaveStyle({ right: '0px' })
    expect(lastViewerProps?.viewportControl).toBeUndefined()
    expect(lastViewerProps?.viewportControlLeft).toBeTruthy()
    expect(lastViewerProps?.sidePanelDetails).toBeTruthy()
  })

  describe('full-page mode (#1841)', () => {
    // A stand-in OSD viewer: tests drive the 'full-page' event by hand.
    function fakeViewer(initiallyFullPage = false) {
      let onFullPage: ((event: { fullPage: boolean }) => void) | null = null
      // viewer.element hosts the full-page strip portal — attach it inside
      // the mock viewer's tree so RTL cleanup removes it with the render.
      const element = document.createElement('div')
      screen.getByTestId('image-viewer').appendChild(element)
      const viewer = {
        container: document.createElement('div'),
        element,
        isFullPage: () => initiallyFullPage,
        addHandler: (name: string, handler: (event: { fullPage: boolean }) => void) => {
          if (name === 'full-page') onFullPage = handler
        },
      }
      const ready = lastViewerProps?.onViewerReady
      if (typeof ready !== 'function') throw new Error('Missing onViewerReady')
      act(() => ready(viewer))
      return {
        viewer,
        setFullPage: (fullPage: boolean) => act(() => onFullPage?.({ fullPage })),
      }
    }

    it('keeps a single edge nav inside the viewer in both modes', () => {
      const { props } = renderViewer({ itemId: 101 })
      const viewerEl = screen.getByTestId('image-viewer')
      // Always in the viewer — the container's right edge tracks the side
      // panel, and the same element survives the full-page handoff.
      expect(within(viewerEl).getByTestId('sequence-nav-overlay')).toBeInTheDocument()
      const { setFullPage } = fakeViewer()

      setFullPage(true)
      const nav = within(viewerEl).getByTestId('sequence-nav-overlay')
      expect(nav).toHaveStyle({ right: '0px' })
      expect(screen.getAllByRole('button', { name: 'Next image' })).toHaveLength(1)
      fireEvent.click(within(viewerEl).getByRole('button', { name: 'Next image' }))
      expect(props.onSelectItem).toHaveBeenCalledWith(102)

      setFullPage(false)
      expect(screen.getAllByTestId('sequence-nav-overlay')).toHaveLength(1)
      expect(within(viewerEl).getByTestId('sequence-nav-overlay')).toBeInTheDocument()
    })

    it('shows the nav at once when the viewer opens already full-page', () => {
      renderViewer({ itemId: 101 })
      fakeViewer(true)
      const viewerEl = screen.getByTestId('image-viewer')
      expect(within(viewerEl).getByTestId('sequence-nav-overlay')).toBeInTheDocument()
    })

    it('drops the corner furniture below the overlay strip in full-page', () => {
      renderViewer()
      const { viewer, setFullPage } = fakeViewer()
      // jsdom has no layout — stub the strip's rendered height so the
      // overlay's measure hands a real inset to the corner furniture.
      const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(88)
      try {
        setFullPage(true)
        // The strip bands the frame top inside viewer.element — outside the
        // image container, so the open side panel can't clip its right end.
        const strip = screen.getByTestId('sequence-strip-overlay')
        expect(strip).toBeInTheDocument()
        expect(viewer.element).toContainElement(strip)
        // ImageViewer insets the viewport's top edge by the same amount.
        expect(lastViewerProps?.viewportTopInset).toBe(88)
        // The info card stays at the image area's top edge — the container
        // itself drops, so no card offset is needed.
        const drawer = screen.getByRole('heading', { level: 2, name: 'Slice 1' }).closest('aside')!
        expect(drawer).toHaveStyle({ top: '0px' })

        setFullPage(false)
        expect(screen.queryByTestId('sequence-strip-overlay')).toBeNull()
        expect(lastViewerProps?.viewportTopInset).toBe(0)
        expect(drawer).toHaveStyle({ top: '0px' })
      } finally {
        height.mockRestore()
      }
    })

    it('releases a focused chevron hold when a full-page step replaces the viewer', () => {
      vi.useFakeTimers()
      try {
        const { props, rerender } = renderViewer({ itemId: 101 })
        const { setFullPage } = fakeViewer()
        setFullPage(true)
        // Keyboard focus on a chevron holds the nav open with no hide clock.
        const next = within(screen.getByTestId('image-viewer')).getByRole('button', {
          name: 'Next image',
        })
        act(() => next.focus())
        fireEvent.click(next)
        expect(props.onSelectItem).toHaveBeenCalledWith(102)

        // The parent steps to 102: the keyed viewer — and the focused chevron
        // portaled into it — unmount without a blur.
        rerender(<SequenceCollectionViewer {...props} itemId={102} />)
        expect(next).not.toBeInTheDocument()
        expect(screen.getByTestId('image-viewer')).toHaveAttribute('data-image-id', '102')
        act(() => {
          vi.advanceTimersByTime(5000)
        })
        // Still held: the stale focus flag survived the unmount.
        expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '1' })

        // The replacement viewer comes up already full-page (the handoff) and
        // releases the hold, so the nav fades on the normal idle clock.
        fakeViewer(true)
        act(() => {
          vi.advanceTimersByTime(2000)
        })
        expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '0' })
      } finally {
        vi.useRealTimers()
      }
    })

    it('releases a focused chevron hold when a normal step replaces the viewer', () => {
      vi.useFakeTimers()
      try {
        const { props, rerender } = renderViewer({ itemId: 101 })
        fakeViewer()
        const next = within(screen.getByTestId('image-viewer')).getByRole('button', {
          name: 'Next image',
        })
        act(() => next.focus())
        fireEvent.click(next)
        expect(props.onSelectItem).toHaveBeenCalledWith(102)

        // The parent steps to 102: the keyed viewer — and the focused chevron
        // portaled into it — unmount without a blur.
        rerender(<SequenceCollectionViewer {...props} itemId={102} />)
        expect(next).not.toBeInTheDocument()

        // The replacement viewer comes up in normal layout and still releases
        // the stale hold, so the nav fades on the normal idle clock.
        fakeViewer()
        act(() => {
          vi.advanceTimersByTime(2000)
        })
        expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '0' })
      } finally {
        vi.useRealTimers()
      }
    })

    it('reveals the nav on pointer activity over the viewer', () => {
      vi.useFakeTimers()
      try {
        renderViewer({ itemId: 101 })
        const { viewer, setFullPage } = fakeViewer()
        setFullPage(true)
        const nav = screen.getByTestId('sequence-nav-overlay')
        // Let any reveal from mounting fade out first.
        act(() => {
          vi.advanceTimersByTime(2000)
        })
        expect(nav).toHaveStyle({ opacity: '0' })
        act(() => {
          viewer.container.dispatchEvent(new Event('pointermove'))
        })
        expect(nav).toHaveStyle({ opacity: '1' })
        act(() => {
          vi.advanceTimersByTime(2000)
        })
        expect(nav).toHaveStyle({ opacity: '0' })
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('keeps navigation from covering an open Markers drawer', () => {
    renderViewer({ markersEnabled: true })
    const frame = screen.getByTestId('sequence-viewer-frame')
    fireEvent.pointerMove(frame)
    const callback = lastViewerProps?.onMarkersDrawerOpenChange
    if (typeof callback !== 'function') throw new Error('Missing drawer callback')
    act(() => callback(true))
    expect(screen.getByRole('button', { name: 'Next image' })).toHaveAttribute('tabindex', '-1')
    expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '0' })
    expect(screen.getByRole('button', { name: 'Next image' })).toHaveStyle({
      pointerEvents: 'none',
    })
    act(() => callback(false))
    expect(screen.getByRole('button', { name: 'Next image' })).toHaveAttribute('tabindex', '0')
    expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '1' })
  })
  it('badges linked filmstrip members and leaves homed members unmarked (#2101)', () => {
    // seqCollection id is 1 (fixture default): id 100 lives here, 101/102
    // are linked from a category home.
    const mixed = seqCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          sortOrder: 0,
          homeCollectionId: 1,
          location: {
            categoryPath: 'Anatomy',
            homeCollectionId: 1,
            homeCollectionName: 'Skull comparison',
          },
        }),
        makeImage({
          id: 101,
          name: 'Slice 2',
          sortOrder: 1,
          homeCollectionId: null,
          categoryId: 10,
          location: {
            categoryPath: 'Anatomy › Histology',
            homeCollectionId: null,
            homeCollectionName: null,
          },
        }),
        makeImage({ id: 102, name: 'Slice 3', sortOrder: 2, homeCollectionId: null }),
      ],
    })
    renderViewer({ collection: mixed, homesEnabled: true })

    const badges = screen.getAllByTestId('linked-member-badge')
    expect(badges).toHaveLength(2)
    expect(badges[0]).toHaveAttribute(
      'aria-label',
      'Linked member — the image lives in “Anatomy › Histology”',
    )
    // No home anywhere — the Browse root is the home.
    expect(badges[1]).toHaveAttribute(
      'aria-label',
      'Linked member — the image lives in “Browse root”',
    )
  })

  it('renders no filmstrip badges when the homes flag is off', () => {
    renderViewer()
    expect(screen.queryByTestId('linked-member-badge')).toBeNull()
  })

  it('keeps the linked badge in its corner beside the centred hidden badge', () => {
    renderViewer({
      collection: seqCollection({
        images: [makeImage({ id: 101, name: 'Slice 2', active: false, homeCollectionId: null })],
      }),
      homesEnabled: true,
    })
    const thumb = screen.getByRole('button', { name: 'Go to Slice 2 (hidden from students)' })
    expect(within(thumb).getByTestId('hidden-image-badge')).toBeInTheDocument()
    expect(within(thumb).getByTestId('linked-member-badge')).toHaveStyle({ left: '3px' })
  })

  it('renders the first image and position when no item is selected', () => {
    renderViewer()
    expect(screen.getByTestId('image-viewer')).toHaveAttribute('data-image-id', '100')
    expect(screen.getByTestId('sequence-position')).toHaveTextContent('1 of 3')
    expect(screen.getByRole('button', { name: 'Previous image' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next image' })).toBeEnabled()
  })

  it('opens on the image named by ?item=', () => {
    renderViewer({ itemId: 101 })
    expect(screen.getByTestId('image-viewer')).toHaveAttribute('data-image-id', '101')
    expect(screen.getByTestId('sequence-position')).toHaveTextContent('2 of 3')
  })

  it('falls back to the first image when ?item= is not a visible member', () => {
    renderViewer({ itemId: 999 })
    expect(screen.getByTestId('image-viewer')).toHaveAttribute('data-image-id', '100')
  })

  it('navigates with Previous and Next buttons', () => {
    const { props } = renderViewer({ itemId: 101 })
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(props.onSelectItem).toHaveBeenCalledWith(102)
    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }))
    expect(props.onSelectItem).toHaveBeenCalledWith(100)
  })

  it('disables Previous on the first image and Next on the last', () => {
    renderViewer({ itemId: 102 })
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous image' })).toBeEnabled()
  })

  it('keeps the edge nav hidden until pointer activity, then fades it out (#1561)', () => {
    vi.useFakeTimers()
    try {
      renderViewer()
      const frame = screen.getByTestId('sequence-viewer-frame')
      const overlay = screen.getByTestId('sequence-nav-overlay')
      const next = screen.getByRole('button', { name: 'Next image' })
      // Autofocus reveals the nav on mount (#1564) — the cue fades on the
      // same idle clock.
      expect(overlay).toHaveStyle({ opacity: '1' })
      act(() => vi.advanceTimersByTime(2000))
      expect(overlay).toHaveStyle({ opacity: '0' })
      expect(next).toHaveStyle({ pointerEvents: 'none' })

      fireEvent.pointerEnter(frame)
      expect(overlay).toHaveStyle({ opacity: '1' })
      expect(next).toHaveStyle({ pointerEvents: 'auto' })

      // Pointer activity keeps the nav alive…
      act(() => vi.advanceTimersByTime(1500))
      fireEvent.pointerMove(frame)
      act(() => vi.advanceTimersByTime(1500))
      expect(overlay).toHaveStyle({ opacity: '1' })
      // …then it fades back out once the pointer has been idle.
      act(() => vi.advanceTimersByTime(2000))
      expect(overlay).toHaveStyle({ opacity: '0' })
      expect(next).toHaveStyle({ pointerEvents: 'none' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('hides the edge nav immediately when the pointer leaves the frame', () => {
    renderViewer()
    const frame = screen.getByTestId('sequence-viewer-frame')
    const overlay = screen.getByTestId('sequence-nav-overlay')
    fireEvent.pointerEnter(frame)
    expect(overlay).toHaveStyle({ opacity: '1' })
    fireEvent.pointerLeave(frame)
    expect(overlay).toHaveStyle({ opacity: '0' })
  })

  it('reveals the edge nav when a button receives keyboard focus', () => {
    renderViewer()
    const overlay = screen.getByTestId('sequence-nav-overlay')
    const next = screen.getByRole('button', { name: 'Next image' })
    fireEvent.focus(next)
    expect(overlay).toHaveStyle({ opacity: '1' })
    expect(next).toHaveStyle({ pointerEvents: 'auto' })
  })

  it('keeps the edge nav visible while a button holds focus, fading only after blur (#1561)', () => {
    vi.useFakeTimers()
    try {
      renderViewer()
      const overlay = screen.getByTestId('sequence-nav-overlay')
      const next = screen.getByRole('button', { name: 'Next image' })
      const prev = screen.getByRole('button', { name: 'Previous image' })

      fireEvent.focus(next)
      // Well past the idle delay — the focused button must stay visible and
      // interactive for keyboard users.
      act(() => vi.advanceTimersByTime(5000))
      expect(overlay).toHaveStyle({ opacity: '1' })
      expect(next).toHaveStyle({ pointerEvents: 'auto' })

      // Focus moving to the other edge button keeps the nav open…
      fireEvent.blur(next, { relatedTarget: prev })
      fireEvent.focus(prev)
      act(() => vi.advanceTimersByTime(5000))
      expect(overlay).toHaveStyle({ opacity: '1' })

      // Pointer activity or leaving the frame can't hide nav while focused…
      fireEvent.pointerMove(screen.getByTestId('sequence-viewer-frame'))
      fireEvent.pointerLeave(screen.getByTestId('sequence-viewer-frame'))
      act(() => vi.advanceTimersByTime(5000))
      expect(overlay).toHaveStyle({ opacity: '1' })

      // …and only after focus leaves the overlay does the idle fade begin.
      fireEvent.blur(prev, { relatedTarget: null })
      act(() => vi.advanceTimersByTime(2000))
      expect(overlay).toHaveStyle({ opacity: '0' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('navigates with ArrowLeft/ArrowRight from inside the viewer region', () => {
    const { props } = renderViewer({ itemId: 101 })
    const region = screen.getByTestId('sequence-collection-viewer')
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(props.onSelectItem).toHaveBeenCalledWith(102)
    fireEvent.keyDown(region, { key: 'ArrowLeft' })
    expect(props.onSelectItem).toHaveBeenCalledWith(100)
  })

  it('navigates with arrows even when focus sits outside the region (#1567)', () => {
    // After a dialog closes or a nav control is clicked, focus lands on a
    // header button — the document-level binding must still step the
    // sequence without the user clicking back into the viewer.
    const { props } = renderViewer({ itemId: 101 })
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(props.onSelectItem).toHaveBeenCalledWith(102)
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(props.onSelectItem).toHaveBeenCalledWith(100)
  })

  it('yields arrow keys while a dialog or menu is open (#1567)', () => {
    const { props } = renderViewer({ itemId: 101 })
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const inside = document.createElement('button')
    dialog.appendChild(inside)
    document.body.appendChild(dialog)
    try {
      // Events inside the dialog…
      fireEvent.keyDown(inside, { key: 'ArrowRight' })
      expect(props.onSelectItem).not.toHaveBeenCalled()
      // …and even on the page while the dialog is mounted.
      fireEvent.keyDown(document.body, { key: 'ArrowRight' })
      expect(props.onSelectItem).not.toHaveBeenCalled()
    } finally {
      dialog.remove()
    }
  })

  it('steps the sequence beside a collapsed My collections drawer, and yields while it is open (#1608)', () => {
    // The drawer stays mounted while closed — the sequence viewer's
    // document-level dialog check must not see its hidden sheet.
    const { props } = renderViewer({ itemId: 101 })
    const drawer = render(
      <MyCollectionsDrawer
        collections={[makeCollectionSummary()]}
        categories={[]}
        programs={[]}
        groups={[]}
        open={false}
        pinned={false}
        onOpenChange={vi.fn()}
        onPinnedChange={vi.fn()}
        onOpen={vi.fn()}
        onNewCollection={vi.fn()}
      />,
    )

    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(props.onSelectItem).toHaveBeenCalledWith(102)

    // Open the temporary sheet — a live dialog owns the page's arrow keys.
    props.onSelectItem.mockClear()
    drawer.rerender(
      <MyCollectionsDrawer
        collections={[makeCollectionSummary()]}
        categories={[]}
        programs={[]}
        groups={[]}
        open
        pinned={false}
        onOpenChange={vi.fn()}
        onPinnedChange={vi.fn()}
        onOpen={vi.fn()}
        onNewCollection={vi.fn()}
      />,
    )
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(props.onSelectItem).not.toHaveBeenCalled()
  })

  it('yields arrow keys to a focused tab strip (#1567)', () => {
    // MUI Tabs (the AppShell nav) move between tabs on ←/→ — the
    // document-level binding must not eat a roving-focus widget's keys.
    const { props } = renderViewer({ itemId: 101 })
    const tablist = document.createElement('div')
    tablist.setAttribute('role', 'tablist')
    const tab = document.createElement('button')
    tab.setAttribute('role', 'tab')
    tablist.appendChild(tab)
    document.body.appendChild(tablist)
    try {
      fireEvent.keyDown(tab, { key: 'ArrowRight' })
      expect(props.onSelectItem).not.toHaveBeenCalled()
    } finally {
      tablist.remove()
    }
  })

  it('autofocuses the region so arrows step the sequence immediately (#1564)', () => {
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      const { props } = renderViewer({ itemId: 101 })
      const region = screen.getByTestId('sequence-collection-viewer')
      // Focus lands on the region on mount — pressing → advances without the
      // user clicking into the viewer first.
      expect(region).toHaveFocus()
      // preventScroll keeps the collection header in view; the focus reveal
      // of the edge nav is the cue that ←/→ control the viewer.
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
      expect(screen.getByTestId('sequence-nav-overlay')).toHaveStyle({ opacity: '1' })
      fireEvent.keyDown(document.activeElement ?? region, { key: 'ArrowRight' })
      expect(props.onSelectItem).toHaveBeenCalledWith(102)
    } finally {
      focusSpy.mockRestore()
    }
  })

  it('does not steal focus when switching images, but refocuses per collection', () => {
    const first = seqCollection()
    const second = seqCollection({ id: first.id + 1 })
    const { rerender, props } = renderViewer()
    const region = screen.getByTestId('sequence-collection-viewer')
    expect(region).toHaveFocus()
    // An item change (same collection) must not re-steal focus…
    ;(document.activeElement as HTMLElement).blur()
    rerender(
      <SequenceCollectionViewer
        {...{
          collection: first,
          itemId: 101,
          onSelectItem: props.onSelectItem,
          onOpenImage: props.onOpenImage,
          onImageRenewed: props.onImageRenewed,
          onError: props.onError,
        }}
      />,
    )
    expect(region).not.toHaveFocus()
    // …but opening a different collection focuses the region again.
    rerender(
      <SequenceCollectionViewer
        {...{
          collection: second,
          itemId: null,
          onSelectItem: props.onSelectItem,
          onOpenImage: props.onOpenImage,
          onImageRenewed: props.onImageRenewed,
          onError: props.onError,
        }}
      />,
    )
    expect(region).toHaveFocus()
  })

  it('renders the filmstrip above the viewer (#1564)', () => {
    renderViewer()
    const strip = screen.getByTestId('sequence-thumbnail-strip')
    const frame = screen.getByTestId('sequence-viewer-frame')
    // compareDocumentPosition: FOLLOWING means the frame comes after the
    // strip in DOM order — i.e. the strip sits above the image.
    expect(strip.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('does not treat arrow keys inside editable fields as navigation', () => {
    const { props } = renderViewer({ itemId: 101 })
    const region = screen.getByTestId('sequence-collection-viewer')
    const input = document.createElement('input')
    region.appendChild(input)
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    expect(props.onSelectItem).not.toHaveBeenCalled()
  })

  it('opens the current image in the regular ?image= view from the details header', () => {
    const collection = seqCollection()
    const { props } = renderViewer({ collection, itemId: 101 })
    // "Open" lives right-aligned in the panel's Image details header row.
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
    const openButton = screen.getByRole('button', { name: 'Open' })
    // Same-tab, in-app navigation (#1624): the launch icon, and no href/target
    // that would open a new tab.
    expect(openButton.querySelector('[data-testid="LaunchIcon"]')).not.toBeNull()
    expect(openButton).not.toHaveAttribute('href')
    expect(openButton).not.toHaveAttribute('target')
    fireEvent.click(openButton)
    expect(props.onOpenImage).toHaveBeenCalledWith(collection.images[1])
  })

  it('routes the details-tab pencil to onEditImage for editors only', () => {
    const collection = seqCollection()
    const onEditImage = vi.fn()
    renderViewer({ collection, itemId: 101, canEditContent: true, onEditImage })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit image details' }))
    expect(onEditImage).toHaveBeenCalledWith(collection.images[1])
  })

  it('omits the details-tab pencil without edit capability or a handler', () => {
    // No handler at all.
    renderViewer({ itemId: 101, canEditContent: true })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
    expect(screen.queryByRole('button', { name: 'Edit image details' })).not.toBeInTheDocument()
  })

  it('omits the details-tab pencil for read-only viewers', () => {
    renderViewer({ itemId: 101, canEditContent: false, onEditImage: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
    expect(screen.queryByRole('button', { name: 'Edit image details' })).not.toBeInTheDocument()
  })

  it("lists the current member's collection memberships in the Links tab", async () => {
    // The endpoint returns the open collection too — it must be filtered:
    // its link would drop ?item= and reset the sequence to the first slide.
    fetchImageCollectionsMock.mockResolvedValue([
      makeApiCollectionSummary({ id: 1, name: 'Open sequence' }),
      makeApiCollectionSummary({ id: 7, name: 'Italian Cathedrals' }),
      makeApiCollectionSummary({ id: 9, name: 'Lab 2' }),
    ])
    const onOpenCollection = vi.fn()
    renderViewer({ itemId: 101, onOpenCollection })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    await screen.findByText('This image is also in these collections:')
    expect(fetchImageCollectionsMock).toHaveBeenCalledWith(101)
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Italian Cathedrals', 'Lab 2'])
    // A real href backs every name (modifier-click opens a new tab); a plain
    // click navigates in-app instead.
    expect(links[0]).toHaveAttribute('href', expect.stringContaining('?collection=7'))
    fireEvent.click(links[0])
    expect(onOpenCollection).toHaveBeenCalledWith(7)
  })

  it('hides the membership block without a handler or rows', async () => {
    // No onOpenCollection — no fetch at all.
    renderViewer({ itemId: 101 })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    await screen.findByRole('button', { name: 'Share View' })
    expect(fetchImageCollectionsMock).not.toHaveBeenCalled()
    expect(screen.queryByText('This image is also in these collections:')).not.toBeInTheDocument()
    // Empty membership — the section never mounts.
    fetchImageCollectionsMock.mockResolvedValue([])
    renderViewer({ itemId: 101, onOpenCollection: vi.fn() })
    await waitFor(() => expect(fetchImageCollectionsMock).toHaveBeenCalledWith(101))
    expect(screen.queryByText('This image is also in these collections:')).not.toBeInTheDocument()
  })

  it('hides the membership block when only the open collection contains the image', async () => {
    fetchImageCollectionsMock.mockResolvedValue([
      makeApiCollectionSummary({ id: 1, name: 'Open sequence' }),
    ])
    renderViewer({ itemId: 101, onOpenCollection: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
    await screen.findByRole('button', { name: 'Share View' })
    await waitFor(() => expect(fetchImageCollectionsMock).toHaveBeenCalledWith(101))
    expect(screen.queryByText('This image is also in these collections:')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open sequence' })).not.toBeInTheDocument()
  })

  it('navigates by clicking a strip thumbnail and marks the current one', () => {
    const { props } = renderViewer({ itemId: 101 })
    fireEvent.click(screen.getByRole('button', { name: 'Go to Slice 3' }))
    expect(props.onSelectItem).toHaveBeenCalledWith(102)
    expect(screen.getByRole('button', { name: 'Go to Slice 2' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it('passes read-only props with annotations, overlays and measurement from metadata', () => {
    const meta = {
      canvas_annotations: [{ type: 'rect', id: 'a1' }],
      locked_overlays: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
      measurement_scale: 500,
      measurement_unit: 'mm',
    }
    const collection = seqCollection({ images: [makeImage({ id: 1, metadataExtra: meta })] })
    renderViewer({ collection })
    expect(lastViewerProps).not.toBeNull()
    expect(lastViewerProps!.height).toEqual({ xs: '60vh', md: '100%' })
    expect(lastViewerProps!.canEditContent).toBe(false)
    expect(lastViewerProps!.canvasAnnotations).toEqual(meta.canvas_annotations)
    expect(lastViewerProps!.initialOverlays).toEqual(meta.locked_overlays)
    expect(lastViewerProps!.overlaysLocked).toBe(true)
    expect(lastViewerProps!.measurement).toEqual({ scale: 500, unit: 'mm' })
    // No edit callbacks — the viewer cannot persist anything.
    expect(lastViewerProps!.onCanvasAnnotationsChange).toBeUndefined()
    expect(lastViewerProps!.onLockOverlays).toBeUndefined()
    expect(lastViewerProps!.onSaveCanvasAnnotations).toBeUndefined()
  })

  it('forwards tile-source renewals to onImageRenewed', () => {
    const { props } = renderViewer()
    const fresh = { id: 100 } as never
    act(() => {
      ;(lastViewerProps!.onTileSourceRenewed as (i: unknown) => void)(fresh)
    })
    expect(props.onImageRenewed).toHaveBeenCalledWith(fresh)
  })

  it('surfaces a viewer error and skips to the next available image', () => {
    const { props } = renderViewer({ itemId: 100 })
    act(() => {
      ;(lastViewerProps!.onError as (m: string) => void)('tiles expired')
    })
    expect(props.onError).toHaveBeenCalledWith('tiles expired')
    expect(props.onSelectItem).toHaveBeenCalledWith(101)
  })

  it('shows the empty state when the collection has no visible images', () => {
    renderViewer({ collection: seqCollection({ images: [] }) })
    expect(screen.getByTestId('sequence-viewer-empty')).toHaveTextContent(
      'This collection has no images. Use "Manage Images" to add some.',
    )
    expect(screen.queryByTestId('image-viewer')).not.toBeInTheDocument()
  })

  it('uses simple empty copy for non-editors', () => {
    renderViewer({
      collection: seqCollection({
        images: [],
        permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
      }),
    })
    expect(screen.getByTestId('sequence-viewer-empty')).toHaveTextContent(
      'This collection has no images.',
    )
  })

  it('says all images are restricted when members exist but none are visible (#1529)', () => {
    renderViewer({ collection: seqCollection({ images: [], memberCount: 3 }) })
    expect(screen.getByTestId('sequence-viewer-empty')).toHaveTextContent(
      'All images in this collection are currently restricted.',
    )
  })

  it('shows the unavailable state after every image has failed', () => {
    const collection = seqCollection({ images: images(1) })
    renderViewer({ collection })
    act(() => {
      ;(lastViewerProps!.onError as (m: string) => void)('gone')
    })
    expect(screen.getByTestId('sequence-viewer-unavailable')).toBeInTheDocument()
  })

  it('omits Graph View on the empty notice — an empty collection has no graph (#2102)', () => {
    const onOpenGraph = vi.fn()
    renderViewer({ collection: seqCollection({ images: [] }), onOpenGraph })
    expect(
      within(screen.getByTestId('sequence-viewer-empty')).queryByRole('button', {
        name: 'Graph View',
      }),
    ).not.toBeInTheDocument()
  })

  it('keeps Graph View reachable on the restricted alert (no panel mounts)', () => {
    const onOpenGraph = vi.fn()
    renderViewer({ collection: seqCollection({ images: [], memberCount: 3 }), onOpenGraph })
    fireEvent.click(
      within(screen.getByTestId('sequence-viewer-empty')).getByRole('button', {
        name: 'Graph View',
      }),
    )
    expect(onOpenGraph).toHaveBeenCalledTimes(1)
  })

  it('keeps member numbering stable when a member fails', () => {
    const { rerender, props } = renderViewer()
    act(() => {
      ;(lastViewerProps!.onError as (m: string) => void)('gone')
    })
    // Slice 1 failed → skipped to Slice 2; position reads 2 of 3, not 1 of 2.
    expect(props.onSelectItem).toHaveBeenCalledWith(101)
    rerender(<SequenceCollectionViewer {...props} itemId={101} />)
    expect(screen.getByTestId('sequence-position')).toHaveTextContent('2 of 3')
    // The failed thumbnail stays visible but dimmed and disabled.
    expect(screen.getByRole('button', { name: 'Go to Slice 1' })).toBeDisabled()
  })

  it('resets failures when a different collection opens', () => {
    const { props, rerender } = renderViewer()
    act(() => {
      ;(lastViewerProps!.onError as (m: string) => void)('gone')
    })
    const next = seqCollection({ id: 77, images: [makeImage({ id: 100, name: 'Slice 1' })] })
    rerender(<SequenceCollectionViewer {...props} collection={next} itemId={100} />)
    // The shared image id is no longer failed under the new collection.
    expect(screen.getByRole('button', { name: 'Go to Slice 1' })).toBeEnabled()
  })

  it('desaturates the filmstrip for a hidden collection (#1566)', () => {
    renderViewer({ hidden: true })
    expect(screen.getByTestId('sequence-thumbnail-strip')).toHaveStyle({
      filter: 'grayscale(1)',
    })
  })

  it('marks a hidden image in the filmstrip', () => {
    renderViewer({
      collection: seqCollection({
        images: [
          makeImage({ id: 100, name: 'Slice 1' }),
          makeImage({ id: 101, name: 'Slice 2', active: false }),
        ],
      }),
    })
    const hiddenThumb = screen.getByRole('button', {
      name: 'Go to Slice 2 (hidden from students)',
    })
    expect(within(hiddenThumb).getByTestId('hidden-image-badge')).toBeInTheDocument()
    expect(within(hiddenThumb).getByRole('img', { name: 'Slice 2' })).toHaveStyle({
      filter: 'grayscale(1)',
    })
    const visibleThumb = screen.getByRole('button', { name: 'Go to Slice 1' })
    expect(within(visibleThumb).queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
  })

  it('overlays the viewer only while the current image is hidden', () => {
    const collection = seqCollection({
      images: [
        makeImage({ id: 100, name: 'Slice 1' }),
        makeImage({ id: 101, name: 'Slice 2', active: false }),
      ],
    })
    const { props, rerender } = renderViewer({ collection, itemId: 100 })
    expect(screen.queryByTestId('hidden-image-overlay')).not.toBeInTheDocument()
    rerender(<SequenceCollectionViewer {...props} itemId={101} />)
    expect(screen.getByTestId('hidden-image-overlay')).toBeInTheDocument()
  })

  describe('filmstrip edge arrows (#1995)', () => {
    // jsdom has no layout, so give the strip its scroll geometry by hand.
    const setStripGeometry = (scrollLeft: number, clientWidth = 200, scrollWidth = 600) => {
      const strip = screen.getByTestId('sequence-thumbnail-strip')
      Object.defineProperties(strip, {
        scrollLeft: { configurable: true, value: scrollLeft },
        clientWidth: { configurable: true, value: clientWidth },
        scrollWidth: { configurable: true, value: scrollWidth },
      })
      return strip
    }
    const sizeStrip = (scrollLeft: number, clientWidth = 200, scrollWidth = 600) => {
      const strip = setStripGeometry(scrollLeft, clientWidth, scrollWidth)
      fireEvent.scroll(strip)
      return strip
    }
    const left = () => screen.queryByRole('button', { name: 'Scroll thumbnails left' })
    const right = () => screen.queryByRole('button', { name: 'Scroll thumbnails right' })

    it('shows no arrows when every thumbnail fits', () => {
      renderViewer()
      sizeStrip(0, 600, 600)
      expect(left()).toBeNull()
      expect(right()).toBeNull()
    })

    it('shows only the arrow toward hidden thumbnails and scrolls by most of a strip', () => {
      renderViewer()
      const strip = sizeStrip(0)
      expect(left()).toBeNull()
      const scrollBy = vi.fn()
      strip.scrollBy = scrollBy as typeof strip.scrollBy
      fireEvent.click(right()!)
      expect(scrollBy).toHaveBeenCalledWith({ left: 160, behavior: 'smooth' })

      sizeStrip(200)
      expect(left()).toBeInTheDocument()
      expect(right()).toBeInTheDocument()

      sizeStrip(400)
      expect(right()).toBeNull()
      fireEvent.click(left()!)
      expect(scrollBy).toHaveBeenLastCalledWith({ left: -160, behavior: 'smooth' })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('measures from the resize observer before any scroll, and on resize', () => {
      // The setup shim never calls back; capture the callback to drive the
      // observer's initial report and a later resize by hand.
      let report: (() => void) | undefined
      vi.stubGlobal(
        'ResizeObserver',
        class implements ResizeObserver {
          constructor(callback: ResizeObserverCallback) {
            report = () => callback([], this)
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      )
      renderViewer()
      setStripGeometry(0)
      act(() => report!())
      expect(right()).toBeInTheDocument()
      expect(left()).toBeNull()

      // Widened until every thumbnail fits: the arrow goes away.
      setStripGeometry(0, 600)
      act(() => report!())
      expect(right()).toBeNull()
    })

    it('keeps the arrows out of the tab order', () => {
      renderViewer()
      sizeStrip(200)
      expect(left()).toHaveAttribute('tabindex', '-1')
      expect(right()).toHaveAttribute('tabindex', '-1')
    })
  })
})

// The title/description card the caption row became — a left-anchored drawer
// inside the OSD viewport (default open, closeable via its 'Close image info'
// control or the mirrored viewport toggle).
describe('info drawer', () => {
  const note = 'Fracture line visible.\nCallus forming medially.'
  const noted = () =>
    seqCollection({ images: [makeImage({ id: 1, name: 'Slice A', description: note })] })

  it('shares both drawer preferences and the selected section with the image viewer', () => {
    const info = renderHook(
      ({ active }) => usePinnedDrawerState('anonymous', 'image-info-drawer', active, true),
      {
        initialProps: { active: true },
      },
    )
    const panel = renderHook(() => useViewerPanelState(0))
    act(() => {
      info.result.current.setOpen(false)
      panel.result.current.setOpen(true)
      panel.result.current.setTab('details')
    })
    info.rerender({ active: false })
    panel.unmount()

    const collection = renderViewer({ collection: noted(), markersEnabled: true })
    const viewer = screen.getByTestId('image-viewer')
    expect(within(viewer).getByRole('button', { name: 'Open image info' })).toBeInTheDocument()
    expect(within(viewer).getByRole('button', { name: 'Show image details' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(viewer).getByRole('button', { name: 'Open image info' }))
    fireEvent.click(within(viewer).getByRole('button', { name: 'Show Markers' }))
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close viewer panel' }))
    collection.unmount()

    info.rerender({ active: true })
    expect(info.result.current.open).toBe(true)
    expect(renderHook(() => useViewerPanelState(0)).result.current).toMatchObject({
      open: false,
      tab: 'markers',
    })
  })

  it('preserves legacy sequence drawer and panel preferences when shared keys are absent', () => {
    localStorage.setItem(
      'hrivpref:sequence-info-drawer:state:user:anonymous',
      JSON.stringify({ open: false, pinned: false }),
    )
    localStorage.setItem(
      'hrivpref:sequence-viewer-panel:state:user:0',
      JSON.stringify({ open: true, pinned: false }),
    )
    localStorage.setItem(
      'hrivpref:sequence-viewer-panel:user:0',
      JSON.stringify({ tab: 'details' }),
    )

    renderViewer({ collection: noted(), markersEnabled: true })
    const viewer = screen.getByTestId('image-viewer')
    expect(within(viewer).getByRole('button', { name: 'Open image info' })).toBeInTheDocument()
    expect(within(viewer).getByRole('button', { name: 'Show image details' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('renders the image name as a level-2 heading', () => {
    renderViewer({ collection: noted() })
    expect(screen.getByRole('heading', { level: 2, name: 'Slice A' })).toBeInTheDocument()
  })

  it('shows the full multi-line note under the title inside the drawer', () => {
    renderViewer({ collection: noted() })
    const heading = screen.getByRole('heading', { level: 2, name: 'Slice A' })
    const drawer = heading.parentElement!.parentElement!
    const noteEl = within(drawer).getByText(/Fracture line/)
    expect(noteEl.textContent).toContain('Fracture line visible.\nCallus forming medially.')
    expect(heading.compareDocumentPosition(noteEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The position counter lives in the thumbnail strip, not the caption.
    expect(screen.getByTestId('sequence-position')).toBeInTheDocument()
  })

  it('keeps the instructor note out of the drawer (it is shared on projectors)', () => {
    renderViewer({
      collection: seqCollection({
        images: [
          makeImage({ id: 1, name: 'Slice A', description: note, instructorNote: 'Staff only' }),
        ],
      }),
    })
    const drawer = screen.getByRole('heading', { level: 2, name: 'Slice A' }).parentElement!
    expect(within(drawer).getByText(/Fracture line/)).toBeInTheDocument()
    expect(within(drawer).queryByText('Staff only')).not.toBeInTheDocument()
    expect(within(drawer).queryByText(/Instructor note/)).not.toBeInTheDocument()
  })

  it('renders no description block without a note', () => {
    renderViewer()
    expect(screen.queryByText(/Fracture/)).not.toBeInTheDocument()
  })

  it('treats a whitespace-only note as absent', () => {
    renderViewer({
      collection: seqCollection({
        images: [makeImage({ id: 1, name: 'Slice A', description: '  \n  ' })],
      }),
    })
    expect(screen.queryByText(/^Description:/)).not.toBeInTheDocument()
    // Only the title row renders — the drawer holds nothing but the name.
    const drawer = screen.getByRole('heading', { level: 2, name: 'Slice A' }).parentElement!
    expect(drawer.textContent).toBe('Slice A')
  })

  it('closes and reopens via its mirrored viewport control', async () => {
    renderViewer({ collection: noted() })
    const viewer = screen.getByTestId('image-viewer')
    expect(within(viewer).getByRole('heading', { level: 2, name: 'Slice A' })).toBeInTheDocument()
    // One toggle rides with the card — open it shows 'Close image info',
    // closed it peeks at the corner as 'Open image info'.
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close image info' }))
    await waitFor(() =>
      expect(within(viewer).queryByRole('heading', { level: 2, name: 'Slice A' })).toBeNull(),
    )
    fireEvent.click(within(viewer).getByRole('button', { name: 'Open image info' }))
    await within(viewer).findByRole('heading', { level: 2, name: 'Slice A' })
  })
})

// The details surface the caption-era drawer became: a tab inside the right
// viewer panel. Content mounts lazily — only while the panel is open on the
// Image details tab — and the keyed provider refreshes rows per member.
describe('image details tab (#1862)', () => {
  const detailed = () =>
    seqCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          copyright: 'CC-BY-4.0',
          width: 2048,
          height: 1536,
          fileSize: 42_000_000,
        }),
        makeImage({ id: 101, name: 'Slice 2' }),
      ],
    })

  function openDetailsTab(viewer = screen.getByTestId('image-viewer')) {
    fireEvent.click(within(viewer).getByRole('button', { name: 'Open viewer panel' }))
    fireEvent.click(within(viewer).getByRole('button', { name: 'Show image details' }))
  }

  it('mounts the viewer panel trigger inside the viewer', () => {
    renderViewer({ collection: detailed() })
    const viewer = screen.getByTestId('image-viewer')
    expect(within(viewer).getByRole('button', { name: 'Open viewer panel' })).toBeInTheDocument()
  })

  it('opens the details tab with member metadata and lazy-fetches source info', async () => {
    fetchImageSourceInfoMock.mockResolvedValue({
      originalFilename: 'slice-1.svs',
      fileType: 'SVS',
      uploadedByName: 'Dr. Who',
    })
    renderViewer({ collection: detailed() })
    expect(fetchImageSourceInfoMock).not.toHaveBeenCalled()

    openDetailsTab()
    const viewer = screen.getByTestId('image-viewer')
    // Panel rows render `<strong>label</strong> value` — assert on the row.
    const row = (label: string) => within(viewer).getByText(label).parentElement!
    await within(viewer).findByText('Copyright:')
    expect(row('Copyright:')).toHaveTextContent('Copyright: CC-BY-4.0')
    expect(row('Dimensions:')).toHaveTextContent('Dimensions: 2048 × 1536')
    expect(fetchImageSourceInfoMock).toHaveBeenCalledWith(100)
    await within(viewer).findByText('Original file:')
    expect(row('Original file:')).toHaveTextContent('Original file: slice-1.svs')
    expect(row('Uploaded by:')).toHaveTextContent('Uploaded by: Dr. Who')
  })

  it('shows resolved program and group names from memberInfoNames', async () => {
    fetchImageSourceInfoMock.mockResolvedValue({
      originalFilename: null,
      fileType: null,
      uploadedByName: null,
    })
    renderViewer({
      collection: detailed(),
      memberInfoNames: new Map([[100, { programNames: ['Histology'], groupNames: ['Block A'] }]]),
    })
    openDetailsTab()
    const viewer = screen.getByTestId('image-viewer')
    const row = (label: string) => within(viewer).getByText(label).parentElement!
    await within(viewer).findByText('Program:')
    expect(row('Program:')).toHaveTextContent('Program: Histology')
    expect(row('Group:')).toHaveTextContent('Group: Block A')
  })

  it('shows placeholder rows when the member has no names entry', async () => {
    renderViewer({ collection: detailed(), memberInfoNames: new Map() })
    openDetailsTab()
    const viewer = screen.getByTestId('image-viewer')
    // The details tab shows every field — unrecorded values render '—'.
    const row = (label: string) => within(viewer).getByText(label).parentElement!
    await within(viewer).findByText('Program:')
    expect(row('Program:')).toHaveTextContent('Program: —')
    expect(row('Group:')).toHaveTextContent('Group: —')
  })

  it('keeps the panel open and refreshes the rows when the member changes', async () => {
    fetchImageSourceInfoMock.mockResolvedValue({
      originalFilename: null,
      fileType: null,
      uploadedByName: null,
    })
    const props: SequenceCollectionViewerProps = {
      collection: detailed(),
      itemId: 100,
      onSelectItem: vi.fn(),
      onOpenImage: vi.fn(),
      onImageRenewed: vi.fn(),
      onError: vi.fn(),
    }
    const { rerender } = render(<SequenceCollectionViewer {...props} />)
    openDetailsTab()
    const viewer = screen.getByTestId('image-viewer')
    const row = (label: string, el: HTMLElement) => within(el).getByText(label).parentElement!
    await within(viewer).findByText('Copyright:')
    expect(row('Copyright:', viewer)).toHaveTextContent('Copyright: CC-BY-4.0')

    // Drawer state persists by design — the keyed details provider remounts,
    // so an open panel swaps to the new member's rows rather than closing.
    rerender(<SequenceCollectionViewer {...props} itemId={101} />)
    const nextViewer = screen.getByTestId('image-viewer')
    await waitFor(() => expect(row('Copyright:', nextViewer)).toHaveTextContent('Copyright: —'))
    await waitFor(() => expect(fetchImageSourceInfoMock).toHaveBeenCalledWith(101))
  })
})

// #1863 — admins/instructors annotate and lock overlays on the active
// member; the App passes the resolved `canEditContent` gate, the hooks
// write through `PATCH /api/images/{id}`, and the saved member swaps back
// in via `onImageRenewed` → `renewCollectionImage`.
describe('annotation and overlay editing (#1863)', () => {
  const entryAnnotations = [{ type: 'rect', id: 'a1', color: '#00ff00' }]
  const draftAnnotations = [{ type: 'text', id: 'd1', color: '#ff0000', text: 'Draft' }]
  const overlayRect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }

  function apiImageResponse(overrides: Partial<api.ApiImage> = {}): api.ApiImage {
    return {
      id: 100,
      name: 'Slice 1',
      thumb: '/t',
      tile_sources: '/s',
      category_id: null,
      copyright: null,
      description: null,
      active: true,
      sort_order: 0,
      version: 2,
      metadata_extra: null,
      created_at: '2024-01-01',
      updated_at: '2024-01-01',
      width: null,
      height: null,
      file_size: null,
      ...overrides,
    }
  }

  const editable = () =>
    seqCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          metadataExtra: { canvas_annotations: entryAnnotations },
        }),
        makeImage({ id: 101, name: 'Slice 2' }),
      ],
    })

  const makeDraftRef = () => ({ current: null as CanvasDraftHandle | null })

  const viewerProp = <T,>(name: string) => lastViewerProps![name] as T

  it('wires the full editing prop set when canEditContent resolves true', () => {
    renderViewer({ collection: editable(), canEditContent: true })
    expect(lastViewerProps!.canEditContent).toBe(true)
    for (const prop of [
      'onCanvasAnnotationsChange',
      'onSaveCanvasAnnotations',
      'onCanvasEditModeChange',
      'onLockOverlays',
      'onUnlockOverlays',
      'onClearOverlays',
    ]) {
      expect(lastViewerProps![prop], prop).toBeTypeOf('function')
    }
    expect(lastViewerProps!.canvasAnnotations).toEqual(entryAnnotations)
    expect(lastViewerProps!.overlaysLocked).toBe(false)
  })

  it('marks the shared draft handle dirty on a local annotation change', () => {
    const draftRef = makeDraftRef()
    renderViewer({ collection: editable(), canEditContent: true, canvasDraftRef: draftRef })
    expect(draftRef.current?.dirty).toBe(false)

    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))

    expect(draftRef.current?.dirty).toBe(true)
    expect(lastViewerProps!.canvasDraftDirty).toBe(true)
    // The draft overlays the entry annotations until saved or discarded.
    expect(lastViewerProps!.canvasAnnotations).toEqual(draftAnnotations)
  })

  it('saves through updateImage and swaps the member via onImageRenewed', async () => {
    const draftRef = makeDraftRef()
    const { props } = renderViewer({
      collection: editable(),
      canEditContent: true,
      canvasDraftRef: draftRef,
    })
    const updated = apiImageResponse({
      version: 2,
      metadata_extra: { canvas_annotations: draftAnnotations },
    })
    updateImageMock.mockResolvedValue(updated)

    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))
    await act(async () => {
      await viewerProp<(a: unknown) => Promise<boolean>>('onSaveCanvasAnnotations')(
        draftAnnotations,
      )
    })

    expect(updateImageMock).toHaveBeenCalledWith(100, {
      metadata_extra_merge: { canvas_annotations: draftAnnotations },
    })
    expect(props.onImageRenewed).toHaveBeenCalledWith(updated)
    expect(draftRef.current?.dirty).toBe(false)
    expect(draftRef.current?.saving).toBe(false)
  })

  it('reports saving on the handle while the PATCH is in flight', async () => {
    const draftRef = makeDraftRef()
    renderViewer({ collection: editable(), canEditContent: true, canvasDraftRef: draftRef })
    let resolvePatch: (image: api.ApiImage) => void = () => {}
    updateImageMock.mockReturnValue(
      new Promise<api.ApiImage>((resolve) => {
        resolvePatch = resolve
      }),
    )
    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))

    let save: Promise<boolean> | undefined
    act(() => {
      save =
        viewerProp<(a: unknown) => Promise<boolean>>('onSaveCanvasAnnotations')(draftAnnotations)
    })
    expect(draftRef.current?.saving).toBe(true)

    await act(async () => resolvePatch(apiImageResponse()))
    await act(async () => {
      await save
    })
    expect(draftRef.current?.saving).toBe(false)
  })

  it('restores the entry annotations when the handle discards the draft', () => {
    const draftRef = makeDraftRef()
    renderViewer({ collection: editable(), canEditContent: true, canvasDraftRef: draftRef })
    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))
    expect(draftRef.current?.dirty).toBe(true)

    act(() => draftRef.current?.discard())

    expect(draftRef.current?.dirty).toBe(false)
    expect(lastViewerProps!.canvasDraftDirty).toBe(false)
    expect(lastViewerProps!.canvasAnnotations).toEqual(entryAnnotations)
  })

  it('ends the edit session and draft on a member switch', () => {
    const draftRef = makeDraftRef()
    const { props, rerender } = renderViewer({
      collection: editable(),
      itemId: 100,
      canEditContent: true,
      canvasDraftRef: draftRef,
    })
    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))
    act(() => viewerProp<(active: boolean) => void>('onCanvasEditModeChange')(true))
    const viewer = screen.getByTestId('image-viewer')
    expect(within(viewer).getByRole('button', { name: 'Open viewer panel' })).toBeDisabled()

    rerender(<SequenceCollectionViewer {...props} itemId={101} />)

    const nextViewer = screen.getByTestId('image-viewer')
    expect(within(nextViewer).getByRole('button', { name: 'Open viewer panel' })).toBeEnabled()
    expect(lastViewerProps!.canvasDraftDirty).toBe(false)
    expect(lastViewerProps!.canvasAnnotations).toEqual([])
    expect(draftRef.current?.dirty).toBe(false)
  })

  it('locks and clears overlays through updateImage', async () => {
    const { props, rerender } = renderViewer({ collection: editable(), canEditContent: true })
    updateImageMock.mockResolvedValue(
      apiImageResponse({ version: 2, metadata_extra: { locked_overlays: [overlayRect] } }),
    )

    await act(async () => {
      await viewerProp<(rects: unknown) => Promise<void>>('onLockOverlays')([overlayRect])
    })
    expect(updateImageMock).toHaveBeenCalledWith(
      100,
      { metadata_extra_merge: { locked_overlays: [overlayRect] } },
      1,
    )
    expect(lastViewerProps!.overlaysLocked).toBe(true)

    // The parent swaps the saved member in via renewCollectionImage — the
    // member now carries the stored locked_overlays.
    const withLocked = seqCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          version: 2,
          metadataExtra: {
            canvas_annotations: entryAnnotations,
            locked_overlays: [overlayRect],
          },
        }),
        makeImage({ id: 101, name: 'Slice 2' }),
      ],
    })
    rerender(<SequenceCollectionViewer {...props} collection={withLocked} />)
    expect(lastViewerProps!.overlaysLocked).toBe(true)

    updateImageMock.mockResolvedValue(apiImageResponse({ version: 3, metadata_extra: {} }))
    await act(async () => {
      await viewerProp<() => Promise<void>>('onClearOverlays')()
    })
    // The clear uses the version returned by the lock write (optimistic
    // concurrency via the shared latestVersionRef).
    expect(updateImageMock).toHaveBeenLastCalledWith(
      100,
      { metadata_extra_merge: { locked_overlays: null } },
      2,
    )
    expect(props.onImageRenewed).toHaveBeenCalledTimes(2)

    // …and after the clear, the swapped-in member no longer carries locked
    // overlays, so the lock disengages.
    const cleared = seqCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          version: 3,
          metadataExtra: { canvas_annotations: entryAnnotations },
        }),
        makeImage({ id: 101, name: 'Slice 2' }),
      ],
    })
    rerender(<SequenceCollectionViewer {...props} collection={cleared} />)
    expect(lastViewerProps!.overlaysLocked).toBe(false)
  })

  it('keeps initialOverlays stable across member metadata swaps for one image', () => {
    // `initialOverlays` feeds ImageViewer's mount effect — a new reference
    // after a lock/clear save would destroy the OSD viewer and reset zoom.
    const { props, rerender } = renderViewer({
      collection: seqCollection({
        images: [
          makeImage({
            id: 100,
            name: 'Slice 1',
            metadataExtra: { locked_overlays: [overlayRect] },
          }),
          makeImage({ id: 101, name: 'Slice 2' }),
        ],
      }),
      canEditContent: true,
    })
    const stableRef = lastViewerProps!.initialOverlays
    expect(stableRef).toEqual([overlayRect])

    // The parent swaps the member after the clear write — same id, metadata
    // changed. The mount prop must keep the entry reference; the live lock
    // state (`overlaysLocked`) still follows the fresh metadata.
    rerender(
      <SequenceCollectionViewer
        {...props}
        collection={seqCollection({
          images: [
            makeImage({ id: 100, name: 'Slice 1', metadataExtra: {} }),
            makeImage({ id: 101, name: 'Slice 2' }),
          ],
        })}
      />,
    )
    expect(lastViewerProps!.initialOverlays).toBe(stableRef)
    expect(lastViewerProps!.overlaysLocked).toBe(false)
  })

  it('recomputes initialOverlays when the member changes', () => {
    const { props, rerender } = renderViewer({
      itemId: 100,
      collection: seqCollection({
        images: [
          makeImage({ id: 100, name: 'Slice 1' }),
          makeImage({
            id: 101,
            name: 'Slice 2',
            metadataExtra: { locked_overlays: [overlayRect] },
          }),
        ],
      }),
      canEditContent: true,
    })
    expect(lastViewerProps!.initialOverlays).toBeUndefined()

    rerender(<SequenceCollectionViewer {...props} itemId={101} />)
    expect(lastViewerProps!.initialOverlays).toEqual([overlayRect])
  })

  it('auto-engages the overlay lock when the member has stored locked overlays', () => {
    renderViewer({
      collection: seqCollection({
        images: [makeImage({ id: 100, metadataExtra: { locked_overlays: [overlayRect] } })],
      }),
      canEditContent: true,
    })
    expect(lastViewerProps!.overlaysLocked).toBe(true)
    expect(lastViewerProps!.initialOverlays).toEqual([overlayRect])
  })

  it('disables the triggers and closes the info drawer on edit-mode entry', async () => {
    renderViewer({
      collection: seqCollection({
        images: [makeImage({ id: 100, name: 'Slice 1', description: 'Long note\nwith lines' })],
      }),
      canEditContent: true,
    })
    const viewer = screen.getByTestId('image-viewer')
    // The info drawer defaults to open.
    expect(within(viewer).getByRole('heading', { level: 2, name: 'Slice 1' })).toBeInTheDocument()

    act(() => viewerProp<(active: boolean) => void>('onCanvasEditModeChange')(true))

    await waitFor(() =>
      expect(
        within(viewer).queryByRole('heading', { level: 2, name: 'Slice 1' }),
      ).not.toBeInTheDocument(),
    )
    expect(within(viewer).getByRole('button', { name: 'Open image info' })).toBeDisabled()
    expect(within(viewer).getByRole('button', { name: 'Open viewer panel' })).toBeDisabled()

    act(() => viewerProp<(active: boolean) => void>('onCanvasEditModeChange')(false))
    expect(within(viewer).getByRole('button', { name: 'Open image info' })).toBeEnabled()
    expect(within(viewer).getByRole('button', { name: 'Open viewer panel' })).toBeEnabled()
  })

  it('registers no handle when canvasDraftRef is not provided', () => {
    renderViewer({ collection: editable(), canEditContent: true })
    // Rendering + editing without a ref must not throw.
    act(() => viewerProp<(a: unknown) => void>('onCanvasAnnotationsChange')(draftAnnotations))
    expect(lastViewerProps!.canvasDraftDirty).toBe(true)
  })
})
