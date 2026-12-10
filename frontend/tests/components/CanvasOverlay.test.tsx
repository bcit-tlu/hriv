/**
 * Minimal frontend test suite for the CanvasOverlay component.
 *
 * Context: Devin Review finding ANALYSIS_0005 flagged the fabric canvas
 * re-initialization when emitAnnotations dependency changes, and the overall
 * lack of automated tests for the canvas overlay feature.  These tests cover:
 *
 * 1. Link URL sanitization — only http/https rendered as clickable anchors
 * 2. View-mode rendering with and without annotations
 * 3. Edit-mode toolbar visibility
 * 4. CanvasAnnotation type contract (shape of serialised annotations)
 * 5. Component returns null when not editing and no annotations present
 *
 * Heavy browser-only dependencies (fabric.js, OpenSeadragon) are mocked so
 * the suite runs in jsdom without a real canvas.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import * as fabric from 'fabric'
import type { CanvasAnnotation } from '../../src/components/CanvasOverlay'
import { useViewerEdgeNav } from '../../src/components/ViewerEdgeNav'
import { clearDraggablePositionCache } from '../../src/useDraggablePosition'

// ---------------------------------------------------------------------------
// Mocks — fabric.js and OpenSeadragon rely on native canvas / WebGL, so we
// stub them out at the module level before importing the component.
// We use `function` (not arrow functions) so they are constructable via `new`.
// ---------------------------------------------------------------------------

const fabricTestState = vi.hoisted(() => ({
  canvases: [] as unknown[],
}))

vi.mock('fabric', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricCanvas(this: any) {
    fabricTestState.canvases.push(this)
    this.objects = []
    this.handlers = new Map()
    this.activeObject = undefined
    this.dispose = vi.fn()
    this.add = vi.fn((obj) => {
      obj.canvas = this
      this.objects.push(obj)
    })
    this.renderAll = vi.fn()
    this.requestRenderAll = vi.fn()
    this.getObjects = vi.fn(() => this.objects)
    this.on = vi.fn((event, handler) => {
      const handlers = this.handlers.get(event) ?? []
      handlers.push(handler)
      this.handlers.set(event, handlers)
    })
    this.off = vi.fn((event, handler) => {
      const handlers = this.handlers.get(event) ?? []
      this.handlers.set(
        event,
        handlers.filter((candidate: unknown) => candidate !== handler),
      )
    })
    this.fire = vi.fn((event, payload) => {
      for (const handler of this.handlers.get(event) ?? []) handler(payload)
    })
    this.getActiveObject = vi.fn(() => this.activeObject)
    this.getActiveObjects = vi.fn(() =>
      this.activeObject instanceof FabricActiveSelection
        ? this.activeObject.getObjects()
        : this.activeObject
          ? [this.activeObject]
          : [],
    )
    this.setActiveObject = vi.fn((obj) => {
      this.activeObject = obj
    })
    this.discardActiveObject = vi.fn(() => {
      if (this.activeObject instanceof FabricActiveSelection) {
        this.activeObject.restoreObjects()
      }
      this.activeObject = undefined
    })
    this.forEachObject = vi.fn((callback) => this.objects.forEach(callback))
    this.clear = vi.fn(() => {
      this.objects = []
      this.activeObject = undefined
    })
    this.getScenePoint = vi.fn(() => ({ x: 0, y: 0 }))
    this.remove = vi.fn((obj) => {
      this.objects = this.objects.filter((candidate: unknown) => candidate !== obj)
    })
    this.selection = true
    this.defaultCursor = 'default'
    this.hoverCursor = 'default'
    this.width = 800
    this.height = 600
    this.setDimensions = vi.fn((dims: { width?: number; height?: number }) => {
      if (dims.width != null) this.width = dims.width
      if (dims.height != null) this.height = dims.height
    })
    this.calcOffset = vi.fn()
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricPoint(this: any, x: number, y: number) {
    this.x = x
    this.y = y
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const objectDimensions = (obj: any) => {
    const stroke = obj.strokeUniform ? 0 : (obj.strokeWidth ?? 0)
    return {
      width:
        (obj.width ?? (obj.rx != null ? obj.rx * 2 : Math.abs((obj.x2 ?? 0) - (obj.x1 ?? 0)))) +
        stroke,
      height:
        (obj.height ?? (obj.ry != null ? obj.ry * 2 : Math.abs((obj.y2 ?? 0) - (obj.y1 ?? 0)))) +
        stroke,
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const objectMatrix = (obj: any, left = obj.left ?? 0, top = obj.top ?? 0) => {
    const angle = ((obj.angle ?? 0) * Math.PI) / 180
    const scaleX = obj.scaleX ?? 1
    const scaleY = obj.scaleY ?? 1
    const a = Math.cos(angle) * scaleX
    const b = Math.sin(angle) * scaleX
    const c = -Math.sin(angle) * scaleY
    const d = Math.cos(angle) * scaleY
    const { width, height } = objectDimensions(obj)
    return [
      a,
      b,
      c,
      d,
      left + width / 2 + a * (-width / 2) + c * (-height / 2),
      top + height / 2 + b * (-width / 2) + d * (-height / 2),
    ]
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const installObjectGeometry = (obj: any) => {
    obj.getPointByOrigin = vi.fn((originX: string, originY: string) => {
      const { width, height } = objectDimensions(obj)
      const [a, b, c, d] = objectMatrix(obj)
      const currentOriginX = obj.originX ?? 'left'
      const currentOriginY = obj.originY ?? 'top'
      const currentXOffset =
        currentOriginX === 'left' ? 0 : currentOriginX === 'right' ? width : width / 2
      const currentYOffset =
        currentOriginY === 'top' ? 0 : currentOriginY === 'bottom' ? height : height / 2
      const targetXOffset = originX === 'left' ? 0 : originX === 'right' ? width : width / 2
      const targetYOffset = originY === 'top' ? 0 : originY === 'bottom' ? height : height / 2
      const deltaX = (targetXOffset - currentXOffset) * (obj.scaleX ?? 1)
      const deltaY = (targetYOffset - currentYOffset) * (obj.scaleY ?? 1)
      return {
        x: (obj.left ?? 0) + a * deltaX + c * deltaY,
        y: (obj.top ?? 0) + b * deltaX + d * deltaY,
      }
    })
    obj.getX = vi.fn(() => obj.getPointByOrigin(obj.originX ?? 'center', 'center').x)
    obj.getY = vi.fn(() => obj.getPointByOrigin('center', obj.originY ?? 'center').y)
    obj.calcTransformMatrix = vi.fn(() => objectMatrix(obj))
    obj.setCoords = vi.fn()
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricRect(this: any, options: Record<string, unknown> = {}) {
    Object.assign(this, options)
    this.set = vi.fn((keyOrValues: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrValues === 'string') {
        this[keyOrValues] = value
      } else {
        Object.assign(this, keyOrValues)
      }
      return this
    })
    installObjectGeometry(this)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricEllipse(this: any, options: Record<string, unknown> = {}) {
    Object.assign(this, options)
    this.set = vi.fn((keyOrValues: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrValues === 'string') {
        this[keyOrValues] = value
      } else {
        Object.assign(this, keyOrValues)
      }
      return this
    })
    installObjectGeometry(this)
  }
  function FabricLine(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this: any,
    pointsOrOptions: number[] | Record<string, unknown> = {},
    lineOptions: Record<string, unknown> = {},
  ) {
    if (Array.isArray(pointsOrOptions)) {
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = pointsOrOptions
      Object.assign(
        this,
        {
          x1,
          y1,
          x2,
          y2,
          left: Math.min(x1, x2),
          top: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
        },
        lineOptions,
      )
    } else {
      Object.assign(this, pointsOrOptions)
    }
    this.set = vi.fn((keyOrValues: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrValues === 'string') {
        this[keyOrValues] = value
      } else {
        Object.assign(this, keyOrValues)
      }
      return this
    })
    installObjectGeometry(this)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricIText(this: any, text = '', options: Record<string, unknown> = {}) {
    Object.assign(this, options)
    this.text = text
    this.set = vi.fn((values: Record<string, unknown>) => Object.assign(this, values))
    this.isEditing = false
    this.selectionStart = 0
    this.selectionEnd = 0
    this.exitEditing = vi.fn(() => {
      this.isEditing = false
    })
    this.enterEditing = vi.fn(() => {
      this.isEditing = true
    })
    this.controls = createObjectDefaultControls()
    installObjectGeometry(this)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricTextbox(this: any, text = '', options: Record<string, unknown> = {}) {
    FabricIText.call(this, text, options)
  }
  FabricTextbox.prototype = Object.create(FabricIText.prototype)
  FabricTextbox.prototype.constructor = FabricTextbox
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricObject(this: any, options: Record<string, unknown> = {}) {
    Object.assign(this, options)
    this.set = vi.fn((keyOrValues: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrValues === 'string') {
        this[keyOrValues] = value
      } else {
        Object.assign(this, keyOrValues)
      }
      return this
    })
    installObjectGeometry(this)
  }

  const changeHeight = vi.fn(
    (
      _eventData: unknown,
      transform: { target: { height?: number; scaleY?: number } },
      _x: number,
      y: number,
    ) => {
      transform.target.height = Math.abs(y)
      return true
    },
  )
  const createObjectDefaultControls = () => ({
    mt: { actionHandler: vi.fn(), actionName: 'scale' },
    mb: { actionHandler: vi.fn(), actionName: 'scale' },
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function FabricActiveSelection(this: any, objects: Array<{ left?: number; top?: number }>) {
    this.objects = objects
    this.absolutePositions = objects.map((obj) => ({ left: obj.left, top: obj.top }))
    const origin = this.absolutePositions[0] ?? { left: 0, top: 0 }
    this.calcTransformMatrix = vi.fn(() => [1, 0, 0, 1, origin.left ?? 0, origin.top ?? 0])
    objects.forEach((obj) => {
      obj.left = (obj.left ?? 0) - (origin.left ?? 0)
      obj.top = (obj.top ?? 0) - (origin.top ?? 0)
      const absolutePosition = this.absolutePositions[objects.indexOf(obj)] ?? { left: 0, top: 0 }
      obj.calcTransformMatrix = vi.fn(() => {
        const [, , , , groupLeft, groupTop] = this.calcTransformMatrix()
        return objectMatrix(
          obj,
          (absolutePosition.left ?? 0) + groupLeft - (origin.left ?? 0),
          (absolutePosition.top ?? 0) + groupTop - (origin.top ?? 0),
        )
      })
    })
    this.getObjects = vi.fn(() => this.objects)
    this.set = vi.fn((keyOrValues: string | Record<string, unknown>, value?: unknown) => {
      if (typeof keyOrValues === 'string') {
        this[keyOrValues] = value
      } else {
        Object.assign(this, keyOrValues)
      }
      return this
    })
    this.restoreObjects = vi.fn(() => {
      this.objects.forEach((obj: { left?: number; top?: number }, index: number) => {
        Object.assign(obj, this.absolutePositions[index])
      })
    })
  }

  return {
    Canvas: FabricCanvas,
    Rect: FabricRect,
    Ellipse: FabricEllipse,
    Line: FabricLine,
    IText: FabricIText,
    Textbox: FabricTextbox,
    ActiveSelection: FabricActiveSelection,
    Point: FabricPoint,
    FabricObject: FabricObject,
    controlsUtils: {
      changeHeight,
      createObjectDefaultControls,
    },
    util: {
      transformPoint: vi.fn((point, matrix) => ({
        x: matrix[0] * point.x + matrix[2] * point.y + matrix[4],
        y: matrix[1] * point.x + matrix[3] * point.y + matrix[5],
      })),
    },
  }
})

vi.mock('openseadragon', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function OSDPoint(this: any, x: number, y: number) {
    this.x = x
    this.y = y
  }
  return { default: { Point: OSDPoint }, Point: OSDPoint }
})

// Now import the component (after mocks are registered)
import CanvasOverlay from '../../src/components/CanvasOverlay'
import { wrapCanvasText } from '../../src/components/canvasText'

describe('wrapCanvasText', () => {
  const context = {
    measureText: (value: string) => ({ width: value.length * 10 }),
  } as Pick<CanvasRenderingContext2D, 'measureText'>

  it('wraps words to the persisted text box width', () => {
    expect(wrapCanvasText(context, 'alpha beta gamma', 100)).toEqual(['alpha beta', 'gamma'])
  })

  it('preserves explicit newlines while wrapping each paragraph', () => {
    expect(wrapCanvasText(context, 'alpha beta\ngamma delta', 60)).toEqual([
      'alpha',
      'beta',
      'gamma',
      'delta',
    ])
  })

  it('keeps a single word that exceeds the available width intact', () => {
    expect(wrapCanvasText(context, 'extraordinary', 40)).toEqual(['extraordinary'])
  })
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal mock OpenSeadragon.Viewer for component props */
function mockViewer() {
  // CanvasOverlay portals its output into viewer.container, so the container
  // must be a real element attached to the document for queries to find it.
  const container = document.createElement('div')
  container.className = 'openseadragon-container'
  document.body.appendChild(container)
  Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
  const handlers = new Map<string, Array<(event?: unknown) => void>>()
  const viewer = {
    container,
    viewport: {
      pixelFromPoint: vi.fn(() => ({ x: 100, y: 100 })),
      pointFromPixel: vi.fn(() => ({ x: 0.1, y: 0.1 })),
      getZoom: vi.fn(() => 1),
    },
    addHandler: vi.fn((event: string, handler: (event?: unknown) => void) => {
      handlers.set(event, [...(handlers.get(event) ?? []), handler])
    }),
    removeHandler: vi.fn((event: string, handler: (event?: unknown) => void) => {
      handlers.set(
        event,
        (handlers.get(event) ?? []).filter((h) => h !== handler),
      )
    }),
    fire: (event: string, payload?: unknown) => {
      for (const handler of handlers.get(event) ?? []) handler(payload)
    },
  }
  return viewer as unknown as Parameters<typeof CanvasOverlay>[0]['viewer'] & {
    fire: (event: string, payload?: unknown) => void
  }
}

/** Factory for a sample annotation */
function makeAnnotation(overrides: Partial<CanvasAnnotation> = {}): CanvasAnnotation {
  return {
    id: 'test-1',
    type: 'rect',
    vpX: 0.1,
    vpY: 0.1,
    vpWidth: 0.2,
    vpHeight: 0.2,
    color: '#FF0000',
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// jsdom lacks ResizeObserver. This fake delivers the initial notification
// synchronously on observe() (per spec), then lets tests trigger further
// deliveries via resizeObserveCallback.
let resizeObserveCallback: ResizeObserverCallback | null = null
class FakeResizeObserver {
  constructor(private cb: ResizeObserverCallback) {}
  observe() {
    resizeObserveCallback = this.cb
    this.cb([], this as unknown as ResizeObserver)
  }
  unobserve() {}
  disconnect() {}
}

describe('CanvasOverlay', () => {
  let viewer: ReturnType<typeof mockViewer>
  const noop = vi.fn()

  beforeEach(() => {
    viewer = mockViewer()
    vi.clearAllMocks()
    clearDraggablePositionCache()
    resizeObserveCallback = null
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    // jsdom does not register active pointers; stub capture so drag handling works
    Element.prototype.setPointerCapture = vi.fn()
    Element.prototype.releasePointerCapture = vi.fn()
    // Flush requestAnimationFrame synchronously so link-box useEffect completes
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    viewer.container.remove()
    vi.unstubAllGlobals()
  })

  // ─── Null / empty renders ───────────────────────────────────────────

  describe('returns null when not editing and no annotations', () => {
    it('renders nothing', () => {
      const { container } = render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={false}
          editMode={false}
          onEditModeChange={noop}
        />,
      )
      expect(container.innerHTML).toBe('')
    })
  })

  // ─── View-mode rendering ────────────────────────────────────────────

  describe('view mode', () => {
    it('renders a view canvas when annotations are present', () => {
      const annotations: CanvasAnnotation[] = [makeAnnotation()]
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={annotations}
          onAnnotationsChange={noop}
          canEdit={false}
          editMode={false}
          onEditModeChange={noop}
        />,
      )
      const canvas = viewer.container.querySelector('canvas')
      expect(canvas).toBeInTheDocument()
    })

    it('does not show the edit toolbar in view mode', () => {
      const annotations: CanvasAnnotation[] = [makeAnnotation()]
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={annotations}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={false}
          onEditModeChange={noop}
        />,
      )
      expect(screen.queryByLabelText('Save & Exit Edit Mode')).not.toBeInTheDocument()
    })
  })

  // ─── Edit-mode rendering ────────────────────────────────────────────

  describe('edit mode', () => {
    it('renders the floating toolbar with expected buttons', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      // MUI Tooltip renders aria-label on the button, not a title attribute
      expect(screen.getByLabelText('Rectangle')).toBeInTheDocument()
      expect(screen.getByLabelText('Circle / Ellipse')).toBeInTheDocument()
      expect(screen.getByLabelText(/Arrow/)).toBeInTheDocument()
      expect(screen.getByLabelText(/Text/)).toBeInTheDocument()
      expect(screen.getByLabelText(/Hyperlink|Link/)).toBeInTheDocument()
      expect(screen.getByLabelText('Delete Selected')).toBeInTheDocument()
      expect(screen.getByLabelText('Clear All Annotations')).toBeInTheDocument()
      expect(screen.getByLabelText('Cancel — discard changes')).toBeInTheDocument()
      expect(screen.getByLabelText('Save & Exit Edit Mode')).toBeInTheDocument()
      expect(screen.getByLabelText('Color')).toBeInTheDocument()
      expect(screen.getByLabelText('Line Thickness')).toBeInTheDocument()
    })

    it('shows the edit-mode info label', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      expect(screen.getByText(/Canvas Edit Mode/)).toBeInTheDocument()
    })

    it('renders a canvas element for fabric.js', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      const canvases = viewer.container.querySelectorAll('canvas')
      expect(canvases.length).toBeGreaterThanOrEqual(1)
    })

    it('renders dotted presentation guides for unselected annotations only', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({ id: 'rect-guide', type: 'rect' }),
            makeAnnotation({
              id: 'text-guide',
              type: 'text',
              text: 'Label',
              vpWidth: 0.2,
              vpHeight: 0.05,
            }),
          ]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const guides = fc
        .getObjects()
        .filter((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor != null)

      expect(
        guides.map((guide: { _annotationGuideFor: string }) => guide._annotationGuideFor),
      ).toEqual(['rect-guide', 'text-guide'])
      for (const guide of guides) {
        expect(guide.stroke).toBe('#000000')
        expect(guide.strokeWidth).toBe(2.5)
        expect(guide.strokeDashArray).toEqual([5, 3])
        expect(guide.selectable).toBe(false)
        expect(guide.evented).toBe(false)
        expect(guide.excludeFromExport).toBe(true)
      }
    })

    it('aligns the dashed guide with the annotation stroked bounds', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[makeAnnotation({ id: 'guided', type: 'rect' })]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const annotation = fc
        .getObjects()
        .find((obj: { _annotationId?: string }) => obj._annotationId === 'guided')
      const guide = fc
        .getObjects()
        .find((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor === 'guided')

      // The guide is centred on the object and expanded by the rendered
      // stroke, so its dashed outline wraps the painted edge.
      const sw = annotation.strokeWidth ?? 0
      const centre = (o: {
        getPointByOrigin: (x: string, y: string) => { x: number; y: number }
      }) => o.getPointByOrigin('center', 'center')
      expect(centre(guide).x).toBeCloseTo(centre(annotation).x)
      expect(centre(guide).y).toBeCloseTo(centre(annotation).y)
      const guideTL = guide.getPointByOrigin('left', 'top')
      expect(guideTL.x).toBeLessThanOrEqual((annotation.left ?? 0) - sw / 2 + 0.001)
      expect(guideTL.y).toBeLessThanOrEqual((annotation.top ?? 0) - sw / 2 + 0.001)
      expect(guide.stroke).toBe('#000000')
    })

    it('wraps an arrow guide around the arrowhead too', () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (pt: { x: number; y: number }) => ({ x: pt.x * 1000, y: pt.y * 1000 }),
      )
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({
              id: 'arrow-guide',
              type: 'arrow',
              vpX: 0.1,
              vpY: 0.1,
              vpWidth: 0,
              vpHeight: 0,
              vpX2: 0.4,
              vpY2: 0.1,
              strokeWidth: 2,
            }),
          ]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const guide = fc
        .getObjects()
        .find((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor === 'arrow-guide')

      // Shaft spans 300px x 0; the guide must also cover the ~24px head
      // painted past each side of the bare line bounds (#1363).
      expect(guide.width).toBeGreaterThanOrEqual(300 + 48)
      expect(guide.height).toBeGreaterThanOrEqual(48)
    })

    it('removes guides from selected annotations while preserving guides on unselected ones', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({ id: 'selected-one', type: 'rect' }),
            makeAnnotation({ id: 'selected-two', type: 'circle' }),
            makeAnnotation({ id: 'unselected', type: 'text', text: 'Label' }),
          ]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const annotationObjects = fc
        .getObjects()
        .filter((obj: { _annotationType?: string }) => obj._annotationType != null)
      const selected = new fabric.ActiveSelection(annotationObjects.slice(0, 2), { canvas: fc })
      fc.setActiveObject(selected)

      act(() => {
        fc.fire('selection:created', { selected: annotationObjects.slice(0, 2) })
      })

      expect(
        fc
          .getObjects()
          .filter((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor != null)
          .map((guide: { _annotationGuideFor: string }) => guide._annotationGuideFor),
      ).toEqual(['unselected'])

      fc.discardActiveObject()
      act(() => {
        fc.fire('selection:cleared', {})
      })

      expect(
        fc
          .getObjects()
          .filter((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor != null)
          .map((guide: { _annotationGuideFor: string }) => guide._annotationGuideFor)
          .sort(),
      ).toEqual(['selected-one', 'selected-two', 'unselected'])
    })

    it('updates an annotation guide while the annotation is being transformed', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[makeAnnotation({ id: 'moving', type: 'rect' })]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const annotation = fc
        .getObjects()
        .find((obj: { _annotationId?: string }) => obj._annotationId === 'moving')
      const guide = () =>
        fc
          .getObjects()
          .find((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor === 'moving')
      const centreX = (obj: { getPointByOrigin: (x: string, y: string) => { x: number } }) =>
        obj.getPointByOrigin('center', 'center').x

      expect(centreX(guide()!)).toBeCloseTo(centreX(annotation))
      annotation.set({ left: 240 })
      act(() => {
        fc.fire('object:moving', { target: annotation })
      })

      expect(centreX(guide()!)).toBeCloseTo(centreX(annotation))
    })

    it('omits presentation guides from saved annotation snapshots', async () => {
      const onAnnotationsChange = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({ id: 'serialize-rect', type: 'rect' }),
            makeAnnotation({ id: 'serialize-text', type: 'text', text: 'Label' }),
          ]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      expect(
        fc
          .getObjects()
          .filter((obj: { _annotationGuideFor?: string }) => obj._annotationGuideFor != null),
      ).toHaveLength(2)

      await act(async () => {
        screen.getByLabelText('Save & Exit Edit Mode').click()
      })

      expect(onAnnotationsChange).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'serialize-rect', type: 'rect' }),
        expect.objectContaining({ id: 'serialize-text', type: 'text' }),
      ])
      const saved = onAnnotationsChange.mock.calls.at(-1)?.[0] as Array<
        CanvasAnnotation & { _annotationGuideFor?: string }
      >
      expect(saved).toHaveLength(2)
      expect(saved.some((annotation) => annotation._annotationGuideFor != null)).toBe(false)
    })

    it('does not persist presentation guides when clearing all annotations', async () => {
      const onAnnotationsChange = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({ id: 'clear-rect', type: 'rect' }),
            makeAnnotation({ id: 'clear-circle', type: 'circle' }),
          ]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      await act(async () => {
        screen.getByLabelText('Clear All Annotations').click()
      })

      expect(onAnnotationsChange).toHaveBeenLastCalledWith([])
    })

    const SELECTION_STYLE = {
      borderColor: '#000000',
      borderScaleFactor: 2,
      cornerColor: '#263238',
      cornerStrokeColor: '#ffffff',
      cornerSize: 10,
      transparentCorners: false,
    }

    it('applies the dark selection styling to loaded annotation objects', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[makeAnnotation({ id: 'styled-rect', type: 'rect' })]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const obj = fc
        .getObjects()
        .find((o: { _annotationId?: string }) => o._annotationId === 'styled-rect')
      expect(obj).toMatchObject(SELECTION_STYLE)
    })

    it('applies the dark selection styling to objects drawn during the session', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      fireEvent.click(screen.getByLabelText('Rectangle'))
      fireEvent.click(screen.getByLabelText('Outlined Rectangle'))

      const fc = fabricTestState.canvases.at(-1) as {
        objects: Array<Record<string, unknown>>
        fire: (event: string, payload?: unknown) => void
        getScenePoint: Mock
      }
      fc.getScenePoint.mockReturnValueOnce({ x: 10, y: 10 }).mockReturnValue({ x: 60, y: 40 })
      act(() => fc.fire('mouse:down', { e: {} }))
      act(() => fc.fire('mouse:move', { e: {} }))
      act(() => fc.fire('mouse:up', { e: {} }))

      const drawn = fc.objects.find((o) => o._annotationType === 'rect')
      expect(drawn).toMatchObject({ selectable: true, ...SELECTION_STYLE })
    })

    it('applies the dark selection styling to toolbar-created text annotations', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      fireEvent.click(screen.getByLabelText('Add Text'))

      const fc = fabricTestState.canvases.at(-1)
      const text = fc
        .getObjects()
        .find((o: { _annotationType?: string }) => o._annotationType === 'text')
      expect(text).toMatchObject(SELECTION_STYLE)
    })

    it('creates text annotations as textboxes with independent dimension controls', () => {
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      act(() => {
        screen.getByLabelText('Add Text').click()
      })

      const fc = fabricTestState.canvases.at(-1)
      const text = fc.getObjects().at(-1)
      expect(text).toBeInstanceOf(fabric.Textbox)
      expect(text.width).toBe(180)
      expect(text.controls.mt.actionHandler).toBe(fabric.controlsUtils.changeHeight)
      expect(text.controls.mb.actionHandler).toBe(fabric.controlsUtils.changeHeight)
      expect(text.controls.mt.actionName).toBe('resizing')
      expect(text.controls.mb.actionName).toBe('resizing')

      const initialScaleY = text.scaleY ?? 1
      text.controls.mt.actionHandler({}, { target: text }, 0, -220)
      expect(text.height).toBe(220)
      expect(text.scaleY ?? 1).toBe(initialScaleY)

      text.controls.mb.actionHandler({}, { target: text }, 0, 260)
      expect(text.height).toBe(260)
      expect(text.scaleY ?? 1).toBe(initialScaleY)
    })

    it('hydrates saved text annotations as textboxes using persisted dimensions', () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({ x: point.x * 100, y: point.y * 100 }),
      )
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({
              type: 'text',
              text: 'Wrapped annotation text',
              vpWidth: 2.5,
              vpHeight: 0.5,
              vpFontSize: 0.2,
            }),
          ]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const text = fc.getObjects()[0]
      expect(text).toBeInstanceOf(fabric.Textbox)
      expect(text.width).toBe(250)
      expect(text.height).toBe(50)
      expect(text.controls.mt.actionHandler).toBe(fabric.controlsUtils.changeHeight)
      expect(text.controls.mb.actionHandler).toBe(fabric.controlsUtils.changeHeight)
    })

    it('emits absolute coordinates when copying and pasting an active selection', () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x * 100,
          y: point.y * 100,
        }),
      )
      ;(viewer.viewport.pointFromPixel as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x / 100,
          y: point.y / 100,
        }),
      )
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const first = new fabric.Rect({
        left: 100,
        top: 50,
        width: 20,
        height: 10,
        strokeWidth: 2,
      })
      const second = new fabric.Rect({
        left: 200,
        top: 80,
        width: 30,
        height: 20,
        scaleX: 1.5,
        scaleY: 0.75,
        angle: 30,
        strokeWidth: 4,
        strokeUniform: true,
      })
      for (const [obj, id] of [
        [first, 'first'],
        [second, 'second'],
      ] as const) {
        const annotated = obj as fabric.FabricObject & {
          _annotationId?: string
          _annotationType?: string
        }
        annotated._annotationId = id
        annotated._annotationType = 'rect'
        fc.add(obj)
      }
      const selection = new fabric.ActiveSelection([first, second], { canvas: fc })
      ;(selection.calcTransformMatrix as Mock).mockReturnValue([1, 0, 0, 1, 150, 80])
      fc.setActiveObject(selection)

      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      })

      const emitted = (noop as Mock).mock.calls.at(-1)?.[0] as CanvasAnnotation[]
      expect(emitted.map((annotation) => annotation.vpX).sort((a, b) => a - b)).toEqual([
        1, 1.52, 2, 2.52,
      ])
      expect(emitted.map((annotation) => annotation.vpY).sort((a, b) => a - b)).toEqual([
        0.5, 0.8, 0.82, 1.12,
      ])
      expect(fc.getActiveObject()).toBeInstanceOf(fabric.ActiveSelection)
    })

    it('keeps serialized coordinates stable across repeated save emits', async () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x * 100,
          y: point.y * 100,
        }),
      )
      ;(viewer.viewport.pointFromPixel as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x / 100,
          y: point.y / 100,
        }),
      )
      const onAnnotationsChange = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const first = new fabric.Rect({ left: 100, top: 50, width: 20, height: 10 })
      const second = new fabric.Rect({ left: 200, top: 80, width: 20, height: 10 })
      for (const [obj, id] of [
        [first, 'first'],
        [second, 'second'],
      ] as const) {
        const annotated = obj as fabric.FabricObject & {
          _annotationId?: string
          _annotationType?: string
        }
        annotated._annotationId = id
        annotated._annotationType = 'rect'
        fc.add(obj)
      }
      fc.setActiveObject(new fabric.ActiveSelection([first, second], { canvas: fc }))

      const saveButton = screen.getByLabelText('Save & Exit Edit Mode')
      await act(async () => {
        saveButton.click()
        saveButton.click()
      })

      expect(onAnnotationsChange).toHaveBeenCalledTimes(2)
      expect(onAnnotationsChange.mock.calls[0][0]).toEqual(onAnnotationsChange.mock.calls[1][0])
      expect(fc.getActiveObject()).toBeInstanceOf(fabric.ActiveSelection)
    })

    it('saves and exits with absolute coordinates without rebuilding the active selection', async () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x * 100,
          y: point.y * 100,
        }),
      )
      ;(viewer.viewport.pointFromPixel as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x / 100,
          y: point.y / 100,
        }),
      )
      const onAnnotationsChange = vi.fn()
      const onEditModeChange = vi.fn()
      const { rerender } = render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={onEditModeChange}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const first = new fabric.Rect({ left: 100, top: 50, width: 20, height: 10 })
      const second = new fabric.Rect({ left: 200, top: 80, width: 20, height: 10 })
      for (const [obj, id] of [
        [first, 'first'],
        [second, 'second'],
      ] as const) {
        const annotated = obj as fabric.FabricObject & {
          _annotationId?: string
          _annotationType?: string
        }
        annotated._annotationId = id
        annotated._annotationType = 'rect'
        fc.add(obj)
      }
      fc.setActiveObject(new fabric.ActiveSelection([first, second], { canvas: fc }))

      await act(async () => {
        screen.getByLabelText('Save & Exit Edit Mode').click()
      })

      expect(onAnnotationsChange).toHaveBeenCalledTimes(1)
      expect(
        onAnnotationsChange.mock.calls[0][0].map((annotation: CanvasAnnotation) => annotation.vpX),
      ).toEqual([1, 2])
      expect(fc.getActiveObject()).toBeInstanceOf(fabric.ActiveSelection)
      expect(onEditModeChange).toHaveBeenCalledWith(false)

      rerender(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={false}
          onEditModeChange={onEditModeChange}
        />,
      )
      expect(fc.dispose).toHaveBeenCalled()
    })

    it('serializes absolute coordinates after an active-selection move without rebuilding it', () => {
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x * 100,
          y: point.y * 100,
        }),
      )
      ;(viewer.viewport.pointFromPixel as Mock).mockImplementation(
        (point: { x: number; y: number }) => ({
          x: point.x / 100,
          y: point.y / 100,
        }),
      )
      const onAnnotationsChange = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )

      const fc = fabricTestState.canvases.at(-1)
      const first = new fabric.Rect({
        left: 100,
        top: 50,
        width: 20,
        height: 10,
        strokeWidth: 2,
      })
      const second = new fabric.Rect({
        left: 200,
        top: 80,
        width: 30,
        height: 20,
        scaleX: 1.5,
        scaleY: 0.75,
        angle: 30,
        strokeWidth: 4,
        strokeUniform: true,
      })
      for (const [obj, id] of [
        [first, 'first'],
        [second, 'second'],
      ] as const) {
        const annotated = obj as fabric.FabricObject & {
          _annotationId?: string
          _annotationType?: string
        }
        annotated._annotationId = id
        annotated._annotationType = 'rect'
        fc.add(obj)
      }
      const selection = new fabric.ActiveSelection([first, second], { canvas: fc })
      fc.setActiveObject(selection)
      ;(selection.calcTransformMatrix as Mock).mockReturnValue([1, 0, 0, 1, 160, 150])

      act(() => {
        fc.fire('object:modified', { target: selection })
      })

      expect(onAnnotationsChange).toHaveBeenCalledTimes(1)
      expect(
        onAnnotationsChange.mock.calls[0][0].map((annotation: CanvasAnnotation) => annotation.vpX),
      ).toEqual([1.6, 2.6])
      expect(
        onAnnotationsChange.mock.calls[0][0].map((annotation: CanvasAnnotation) => annotation.vpY),
      ).toEqual([1.5, 1.8])
      expect(fc.getActiveObject()).toBe(selection)
    })

    it('cancel button restores original annotations and exits edit mode', async () => {
      const original = [makeAnnotation({ id: 'orig-1' })]
      const onAnnotationsChange = vi.fn()
      const onEditModeChange = vi.fn()
      const { rerender } = render(
        <CanvasOverlay
          viewer={viewer}
          annotations={original}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={false}
          onEditModeChange={onEditModeChange}
        />,
      )
      // Enter edit mode
      rerender(
        <CanvasOverlay
          viewer={viewer}
          annotations={original}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={onEditModeChange}
        />,
      )
      // Click cancel
      const cancelBtn = screen.getByLabelText('Cancel — discard changes')
      await act(async () => {
        cancelBtn.click()
      })
      expect(onAnnotationsChange).toHaveBeenCalledWith(original)
      expect(onEditModeChange).toHaveBeenCalledWith(false)
    })

    it('registers a cancel handler that mirrors the Cancel button behavior', async () => {
      const original = [makeAnnotation({ id: 'orig-1' })]
      const onAnnotationsChange = vi.fn()
      const onEditModeChange = vi.fn()
      const registerCancelHandler = vi.fn()
      const { rerender, unmount } = render(
        <CanvasOverlay
          viewer={viewer}
          annotations={original}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={false}
          onEditModeChange={onEditModeChange}
          registerCancelHandler={registerCancelHandler}
        />,
      )
      rerender(
        <CanvasOverlay
          viewer={viewer}
          annotations={original}
          onAnnotationsChange={onAnnotationsChange}
          canEdit={true}
          editMode={true}
          onEditModeChange={onEditModeChange}
          registerCancelHandler={registerCancelHandler}
        />,
      )
      const handler = registerCancelHandler.mock.calls.at(-1)?.[0]
      expect(typeof handler).toBe('function')
      await act(async () => {
        await handler()
      })
      expect(onAnnotationsChange).toHaveBeenCalledWith(original)
      expect(onEditModeChange).toHaveBeenCalledWith(false)
      unmount()
      expect(registerCancelHandler).toHaveBeenLastCalledWith(null)
    })

    it('confirms before discarding a dirty draft', async () => {
      const onAnnotationsChange = vi.fn()
      const onEditModeChange = vi.fn()
      const onDiscardAnnotations = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={onAnnotationsChange}
          onDiscardAnnotations={onDiscardAnnotations}
          isDirty
          canEdit
          editMode
          onEditModeChange={onEditModeChange}
        />,
      )

      await act(async () => {
        screen.getByLabelText('Cancel — discard changes').click()
      })
      expect(screen.getByText('Discard annotation changes?')).toBeInTheDocument()
      expect(onEditModeChange).not.toHaveBeenCalled()

      await act(async () => {
        screen.getByRole('button', { name: 'Keep Editing' }).click()
      })
      expect(onEditModeChange).not.toHaveBeenCalled()

      await act(async () => {
        screen.getByLabelText('Cancel — discard changes').click()
        screen.getByRole('button', { name: 'Discard Changes' }).click()
      })
      expect(onDiscardAnnotations).toHaveBeenCalledOnce()
      expect(onEditModeChange).toHaveBeenCalledWith(false)
    })

    it('tracks live text edits without ending editing and confirms toolbar cancellation', async () => {
      const onAnnotationsChange = vi.fn()
      const onEditModeChange = vi.fn()
      const registerCancelHandler = vi.fn()
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[
            makeAnnotation({
              type: 'text',
              text: 'Original',
              vpWidth: 0.2,
              vpHeight: 0.05,
              vpFontSize: 0.02,
            }),
          ]}
          onAnnotationsChange={onAnnotationsChange}
          canEdit
          editMode
          onEditModeChange={onEditModeChange}
          registerCancelHandler={registerCancelHandler}
        />,
      )

      const canvas = fabricTestState.canvases.at(-1) as {
        objects: Array<{ text: string; isEditing: boolean; exitEditing: Mock }>
        activeObject?: unknown
        fire: Mock
      }
      const text = canvas.objects[0]
      text.isEditing = true
      text.text = 'Updated while editing'
      canvas.activeObject = text

      act(() => canvas.fire('text:changed'))

      expect(text.exitEditing).not.toHaveBeenCalled()
      expect(onAnnotationsChange).toHaveBeenLastCalledWith([
        expect.objectContaining({ type: 'text', text: 'Updated while editing' }),
      ])

      const cancelHandler = registerCancelHandler.mock.calls.at(-1)?.[0]
      await act(async () => {
        await cancelHandler()
      })
      expect(screen.getByText('Discard annotation changes?')).toBeInTheDocument()
      expect(onEditModeChange).not.toHaveBeenCalled()
    })

    it('stays in edit mode when the explicit save fails', async () => {
      const onEditModeChange = vi.fn()
      const onSaveAnnotations = vi.fn().mockResolvedValue(false)
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={vi.fn()}
          onSaveAnnotations={onSaveAnnotations}
          isDirty
          canEdit
          editMode
          onEditModeChange={onEditModeChange}
        />,
      )

      await act(async () => {
        screen.getByLabelText('Save & Exit Edit Mode').click()
      })

      expect(onSaveAnnotations).toHaveBeenCalledOnce()
      expect(onEditModeChange).not.toHaveBeenCalled()
    })
  })

  // ─── Draggable toolbar ─────────────────────────────────────────────

  describe('draggable toolbar', () => {
    const renderEditMode = (props: Record<string, unknown> = {}) =>
      render(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
          {...props}
        />,
      )

    const getToolbar = () =>
      screen.getByLabelText('Move annotation toolbar').parentElement as HTMLElement

    it('portals the toolbar into the OSD container, flush top and centred', () => {
      renderEditMode()
      const toolbar = getToolbar()
      expect(viewer.container.contains(toolbar)).toBe(true)
      expect(toolbar).toHaveStyle({ top: '0px', left: '50%', transform: 'translateX(-50%)' })
    })

    it('wraps the portaled UI in the marker the selection tracker checks for', () => {
      // ImageViewer's selection tracker skips capture/preventDefault for
      // events inside [data-hriv-canvas-ui]; without the marker on the portal
      // root the toolbar buttons would be left inert.
      renderEditMode()
      const marker = getToolbar().closest('[data-hriv-canvas-ui]')
      expect(marker).not.toBeNull()
      expect(viewer.container.contains(marker)).toBe(true)
    })

    it('renders the drag handle with an accessible label', () => {
      renderEditMode()
      const handle = screen.getByLabelText('Move annotation toolbar')
      expect(handle).toBeInTheDocument()
      expect(handle).toHaveStyle({ touchAction: 'none' })
    })

    it('moves the toolbar on pointer drag and clamps inside the viewer', () => {
      renderEditMode()
      const handle = screen.getByLabelText('Move annotation toolbar')
      const toolbar = getToolbar()
      Object.defineProperty(toolbar, 'offsetWidth', { value: 300, configurable: true })
      Object.defineProperty(toolbar, 'offsetHeight', { value: 40, configurable: true })

      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 400, clientY: 20 })
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 450, clientY: 80 })
      expect(toolbar).toHaveStyle({ left: '50px', top: '60px', transform: 'none' })

      // Drag past the bottom-right corner — clamps to the 800x600 container
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: 800 })
      expect(toolbar).toHaveStyle({ left: '500px', top: '560px' })
      fireEvent.pointerUp(handle, { pointerId: 1 })
    })

    it('nudges the toolbar with arrow keys and resets on Home/double-click', () => {
      renderEditMode()
      const handle = screen.getByLabelText('Move annotation toolbar')
      const toolbar = getToolbar()

      fireEvent.keyDown(handle, { key: 'ArrowRight' })
      expect(toolbar).toHaveStyle({ left: '8px', top: '0px' })

      fireEvent.keyDown(handle, { key: 'ArrowDown', shiftKey: true })
      expect(toolbar).toHaveStyle({ top: '32px' })

      fireEvent.keyDown(handle, { key: 'Home' })
      expect(toolbar).toHaveStyle({ left: '50%' })

      fireEvent.keyDown(handle, { key: 'ArrowLeft' })
      expect(toolbar).toHaveStyle({ left: '0px' })
      fireEvent.doubleClick(handle)
      expect(toolbar).toHaveStyle({ left: '50%' })
    })

    it('lets the move handle consume horizontal arrows while other targets navigate', () => {
      const onPrev = vi.fn()
      const onNext = vi.fn()
      function ViewerWithNavigation() {
        const nav = useViewerEdgeNav({ canPrev: true, canNext: true, onPrev, onNext })
        return (
          <>
            {nav.overlay}
            <button type="button">Other viewer control</button>
            <CanvasOverlay
              viewer={viewer}
              annotations={[]}
              onAnnotationsChange={noop}
              canEdit={true}
              editMode={true}
              onEditModeChange={noop}
            />
          </>
        )
      }

      render(<ViewerWithNavigation />)
      const handle = screen.getByLabelText('Move annotation toolbar')
      const toolbar = getToolbar()
      handle.focus()
      fireEvent.keyDown(handle, { key: 'ArrowRight' })
      expect(toolbar).toHaveStyle({ left: '8px' })
      fireEvent.keyDown(handle, { key: 'ArrowRight' })
      expect(toolbar).toHaveStyle({ left: '16px' })
      fireEvent.keyDown(handle, { key: 'ArrowLeft' })
      expect(toolbar).toHaveStyle({ left: '8px' })
      fireEvent.keyDown(handle.querySelector('svg')!, { key: 'ArrowRight' })
      expect(toolbar).toHaveStyle({ left: '16px' })
      expect(onPrev).not.toHaveBeenCalled()
      expect(onNext).not.toHaveBeenCalled()

      fireEvent.keyDown(screen.getByRole('button', { name: 'Other viewer control' }), {
        key: 'ArrowLeft',
      })
      fireEvent.keyDown(document.body, { key: 'ArrowRight' })
      expect(onPrev).toHaveBeenCalledOnce()
      expect(onNext).toHaveBeenCalledOnce()
    })

    it('restores the dragged position after leaving and re-entering edit mode', () => {
      const utils = renderEditMode()
      const handle = screen.getByLabelText('Move annotation toolbar')
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 100, clientY: 20 })
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 150, clientY: 80 })
      fireEvent.pointerUp(handle, { pointerId: 1 })
      expect(getToolbar()).toHaveStyle({ left: '50px' })

      utils.rerender(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={false}
          onEditModeChange={noop}
        />,
      )
      expect(screen.queryByLabelText('Move annotation toolbar')).not.toBeInTheDocument()

      utils.rerender(
        <CanvasOverlay
          viewer={viewer}
          annotations={[]}
          onAnnotationsChange={noop}
          canEdit={true}
          editMode={true}
          onEditModeChange={noop}
        />,
      )
      const remounted = getToolbar()
      expect(remounted).toHaveStyle({ left: '50px', top: '60px' })
    })

    it('closes an open submenu when a drag starts', async () => {
      renderEditMode()
      fireEvent.click(screen.getByLabelText('Rectangle'))
      expect(await screen.findByLabelText('Outlined Rectangle')).toBeInTheDocument()

      const handle = screen.getByLabelText('Move annotation toolbar')
      fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 10, clientY: 10 })
      // The popover unmounts after its exit transition
      await waitFor(() =>
        expect(screen.queryByLabelText('Outlined Rectangle')).not.toBeInTheDocument(),
      )
      fireEvent.pointerUp(handle, { pointerId: 1 })
    })

    it('renders the tool submenu items without a pre-selected highlight', async () => {
      renderEditMode()
      fireEvent.click(screen.getByLabelText('Rectangle'))
      expect(await screen.findByLabelText('Outlined Rectangle')).toHaveStyle({
        color: 'rgb(255, 255, 255)',
      })
      expect(screen.getByLabelText('Filled Rectangle')).toHaveStyle({
        color: 'rgb(255, 255, 255)',
      })
      fireEvent.click(screen.getByLabelText('Arrow / Line'))
      for (const label of [
        'Plain Line (no arrowhead)',
        'Standard Arrowhead',
        'Triangle Arrowhead',
        'Circle Arrowhead',
      ]) {
        expect(screen.getByLabelText(label)).toHaveStyle({ color: 'rgb(255, 255, 255)' })
      }
    })

    it('closes popovers when the viewer enters full-page mode', async () => {
      renderEditMode()
      fireEvent.click(screen.getByLabelText('Rectangle'))
      expect(await screen.findByLabelText('Outlined Rectangle')).toBeInTheDocument()

      act(() => viewer.fire('full-page', { fullPage: true }))
      await waitFor(() =>
        expect(screen.queryByLabelText('Outlined Rectangle')).not.toBeInTheDocument(),
      )
    })

    it('re-projects the fabric canvas when the viewer resizes during edit mode', () => {
      renderEditMode({ annotations: [makeAnnotation()] })
      const canvas = fabricTestState.canvases.at(-1) as {
        setDimensions: Mock
        calcOffset: Mock
        add: Mock
        objects: unknown[]
      }
      canvas.add.mockClear()

      Object.defineProperty(viewer.container, 'clientWidth', {
        value: 1024,
        configurable: true,
      })
      Object.defineProperty(viewer.container, 'clientHeight', {
        value: 768,
        configurable: true,
      })
      // Deliver a container-resize notification; the rAF mock flushes the
      // reprojection synchronously.
      act(() => {
        resizeObserveCallback?.([], {} as ResizeObserver)
      })

      expect(canvas.setDimensions).toHaveBeenCalledWith({ width: 1024, height: 768 })
      expect(canvas.calcOffset).toHaveBeenCalled()
      // The existing annotation is re-projected and re-added at the new size
      expect(
        (canvas.objects as Array<{ _annotationType?: string }>).some(
          (o) => o._annotationType === 'rect',
        ),
      ).toBe(true)
    })

    it('restores the active text-editing session across a resize reprojection', () => {
      renderEditMode({
        annotations: [makeAnnotation({ id: 'txt-1', type: 'text', text: 'hello' })],
      })
      const canvas = fabricTestState.canvases.at(-1) as {
        objects: Array<{
          _annotationId?: string
          isEditing: boolean
          selectionStart: number
          selectionEnd: number
          enterEditing: Mock
        }>
        setActiveObject: Mock
        getActiveObject: Mock
      }
      const original = canvas.objects.find((o) => o._annotationId === 'txt-1')
      expect(original).toBeTruthy()
      // Simulate an in-progress edit with a selection range
      original!.isEditing = true
      original!.selectionStart = 1
      original!.selectionEnd = 4
      canvas.setActiveObject(original)

      act(() => {
        resizeObserveCallback?.([], {} as ResizeObserver)
      })

      const recreated = canvas.objects.find((o) => o._annotationId === 'txt-1')
      expect(recreated).toBeTruthy()
      expect(recreated).not.toBe(original)
      expect(recreated!.enterEditing).toHaveBeenCalled()
      expect(recreated!.isEditing).toBe(true)
      expect(recreated!.selectionStart).toBe(1)
      expect(recreated!.selectionEnd).toBe(4)
      expect(canvas.getActiveObject()).toBe(recreated)
    })
  })

  // ─── Link URL sanitization (XSS prevention) ────────────────────────

  describe('link URL sanitization', () => {
    /**
     * The component computes link boxes inside a useEffect + requestAnimationFrame.
     * We flush both synchronously via our rAF mock and act().
     * pixelFromPoint is called twice per link (topLeft, bottomRight) so we
     * alternate return values to produce non-zero-size hit areas.
     */
    function renderWithLinks(annotations: CanvasAnnotation[]) {
      let callCount = 0
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(() => {
        callCount++
        return callCount % 2 === 1 ? { x: 10, y: 10 } : { x: 110, y: 40 }
      })
      let result: ReturnType<typeof render>
      act(() => {
        result = render(
          <CanvasOverlay
            viewer={viewer}
            annotations={annotations}
            onAnnotationsChange={noop}
            canEdit={false}
            editMode={false}
            onEditModeChange={noop}
          />,
        )
      })
      return result!
    }

    it('renders an anchor for https:// link annotations in view mode', () => {
      renderWithLinks([
        makeAnnotation({
          id: 'link-safe',
          type: 'link',
          text: 'Safe Link',
          url: 'https://example.com',
          vpFontSize: 0.02,
        }),
      ])
      const anchor = viewer.container.querySelector('a[href="https://example.com"]')
      expect(anchor).toBeInTheDocument()
      expect(anchor?.getAttribute('target')).toBe('_blank')
      expect(anchor?.getAttribute('rel')).toContain('noopener')
    })

    it('renders an anchor for http:// link annotations in view mode', () => {
      renderWithLinks([
        makeAnnotation({
          id: 'link-http',
          type: 'link',
          text: 'HTTP Link',
          url: 'http://example.com',
          vpFontSize: 0.02,
        }),
      ])
      const anchor = viewer.container.querySelector('a[href="http://example.com"]')
      expect(anchor).toBeInTheDocument()
    })

    it('does NOT render an anchor for javascript: protocol links', () => {
      renderWithLinks([
        makeAnnotation({
          id: 'link-xss',
          type: 'link',
          text: 'XSS Link',
          url: 'javascript:alert(1)',
          vpFontSize: 0.02,
        }),
      ])
      const anchor = viewer.container.querySelector('a')
      expect(anchor).not.toBeInTheDocument()
    })

    it('does NOT render an anchor for data: protocol links', () => {
      renderWithLinks([
        makeAnnotation({
          id: 'link-data',
          type: 'link',
          text: 'Data Link',
          url: 'data:text/html,<script>alert(1)</script>',
          vpFontSize: 0.02,
        }),
      ])
      const anchor = viewer.container.querySelector('a')
      expect(anchor).not.toBeInTheDocument()
    })

    it('does NOT render an anchor for empty URL', () => {
      renderWithLinks([
        makeAnnotation({
          id: 'link-empty',
          type: 'link',
          text: 'Empty Link',
          url: '',
          vpFontSize: 0.02,
        }),
      ])
      const anchor = viewer.container.querySelector('a')
      expect(anchor).not.toBeInTheDocument()
    })

    it('renders only safe links among mixed annotations', () => {
      renderWithLinks([
        makeAnnotation({ id: 'r1', type: 'rect' }),
        makeAnnotation({ id: 'c1', type: 'circle' }),
        makeAnnotation({
          id: 'l1',
          type: 'link',
          text: 'Example',
          url: 'https://example.com',
          vpFontSize: 0.02,
        }),
        makeAnnotation({
          id: 'l2',
          type: 'link',
          text: 'Blocked',
          url: 'javascript:void(0)',
          vpFontSize: 0.02,
        }),
      ])
      const anchors = viewer.container.querySelectorAll('a')
      expect(anchors).toHaveLength(1)
      expect(anchors[0].getAttribute('href')).toBe('https://example.com')
    })
  })

  // ─── CanvasAnnotation type contract ─────────────────────────────────

  describe('CanvasAnnotation type contract', () => {
    it('accepts all required fields for a rect annotation', () => {
      const ann: CanvasAnnotation = {
        id: 'r1',
        type: 'rect',
        vpX: 0,
        vpY: 0,
        vpWidth: 1,
        vpHeight: 1,
        color: '#000',
      }
      expect(ann.type).toBe('rect')
      expect(ann.filled).toBeUndefined()
    })

    it('accepts optional fields for an arrow annotation', () => {
      const ann: CanvasAnnotation = {
        id: 'a1',
        type: 'arrow',
        vpX: 0,
        vpY: 0,
        vpWidth: 0,
        vpHeight: 0,
        color: '#000',
        vpX2: 1,
        vpY2: 1,
        arrowStyle: 'triangle',
        strokeWidth: 4,
      }
      expect(ann.arrowStyle).toBe('triangle')
      expect(ann.vpX2).toBe(1)
    })

    it('accepts optional fields for a link annotation', () => {
      const ann: CanvasAnnotation = {
        id: 'l1',
        type: 'link',
        vpX: 0,
        vpY: 0,
        vpWidth: 0.3,
        vpHeight: 0.05,
        color: '#2196F3',
        text: 'Click me',
        url: 'https://example.com',
        vpFontSize: 0.02,
      }
      expect(ann.url).toBe('https://example.com')
      expect(ann.text).toBe('Click me')
    })

    it('supports the filled property for shapes', () => {
      const ann: CanvasAnnotation = {
        id: 'c1',
        type: 'circle',
        vpX: 0,
        vpY: 0,
        vpWidth: 0.5,
        vpHeight: 0.5,
        color: '#4CAF50',
        filled: true,
      }
      expect(ann.filled).toBe(true)
    })

    it('accepts all five annotation types', () => {
      const types: CanvasAnnotation['type'][] = ['rect', 'circle', 'arrow', 'text', 'link']
      for (const t of types) {
        const ann: CanvasAnnotation = {
          id: `type-${t}`,
          type: t,
          vpX: 0,
          vpY: 0,
          vpWidth: 0.1,
          vpHeight: 0.1,
          color: '#000',
        }
        expect(ann.type).toBe(t)
      }
    })

    it('supports the rotation property for rect annotations', () => {
      const ann: CanvasAnnotation = {
        id: 'rot-rect',
        type: 'rect',
        vpX: 0.1,
        vpY: 0.1,
        vpWidth: 0.2,
        vpHeight: 0.1,
        color: '#FF0000',
        rotation: 45,
      }
      expect(ann.rotation).toBe(45)
    })

    it('supports the rotation property for circle annotations', () => {
      const ann: CanvasAnnotation = {
        id: 'rot-circle',
        type: 'circle',
        vpX: 0.2,
        vpY: 0.2,
        vpWidth: 0.1,
        vpHeight: 0.2,
        color: '#00FF00',
        rotation: 30,
      }
      expect(ann.rotation).toBe(30)
      // Elliptical: vpWidth !== vpHeight
      expect(ann.vpWidth).not.toBe(ann.vpHeight)
    })

    it('supports the rotation property for text annotations', () => {
      const ann: CanvasAnnotation = {
        id: 'rot-text',
        type: 'text',
        vpX: 0.1,
        vpY: 0.1,
        vpWidth: 0.3,
        vpHeight: 0.05,
        color: '#0000FF',
        text: 'Rotated',
        rotation: 90,
      }
      expect(ann.rotation).toBe(90)
    })

    it('defaults rotation to undefined when not set', () => {
      const ann: CanvasAnnotation = {
        id: 'no-rot',
        type: 'rect',
        vpX: 0,
        vpY: 0,
        vpWidth: 0.1,
        vpHeight: 0.1,
        color: '#000',
      }
      expect(ann.rotation).toBeUndefined()
    })

    it('supports elliptical dimensions (vpWidth !== vpHeight) on circle type', () => {
      const ann: CanvasAnnotation = {
        id: 'ellipse-1',
        type: 'circle',
        vpX: 0.1,
        vpY: 0.1,
        vpWidth: 0.1,
        vpHeight: 0.2,
        color: '#FF0000',
      }
      expect(ann.type).toBe('circle')
      expect(ann.vpWidth).toBe(0.1)
      expect(ann.vpHeight).toBe(0.2)
      // 2:1 aspect ratio — this is the ellipse case from side-handle resize
      expect(ann.vpHeight / ann.vpWidth).toBe(2)
    })
  })

  // ─── View-mode rotation rendering ──────────────────────────────────

  describe('view-mode rotation rendering', () => {
    /**
     * Render the component in view mode with given annotations, then
     * return the spied canvas 2D context so we can assert on draw calls.
     *
     * We spy on getContext to capture method calls made by redrawViewCanvas.
     * pixelFromPoint is called for topLeft and bottomRight per annotation,
     * so we alternate return values.
     */
    function renderAndCaptureCalls(annotations: CanvasAnnotation[]) {
      // Track all calls to canvas context methods
      const calls: { method: string; args: unknown[] }[] = []
      const realGetContext = HTMLCanvasElement.prototype.getContext

      const ctxProxy = new Proxy({} as CanvasRenderingContext2D, {
        get(_target, prop: string) {
          if (prop === 'canvas') return { width: 800, height: 600 }
          // Return a function that records the call
          return (...args: unknown[]) => {
            calls.push({ method: prop, args })
            // measureText needs to return an object
            if (prop === 'measureText') return { width: 50 }
            return undefined
          }
        },
      })

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        function (this: HTMLCanvasElement, contextId: string, ...rest: any[]) {
          // Return our proxy for the view canvas (non-fabric canvas)
          // Fabric canvas is mocked at module level and won't call this
          if (contextId === '2d') return ctxProxy as unknown as CanvasRenderingContext2D
          return realGetContext.call(this, contextId, ...rest)
        },
      )

      let callCount = 0
      ;(viewer.viewport.pixelFromPoint as Mock).mockImplementation(() => {
        callCount++
        // Alternate: odd calls = topLeft, even calls = bottomRight
        return callCount % 2 === 1 ? { x: 100, y: 100 } : { x: 300, y: 200 }
      })

      act(() => {
        render(
          <CanvasOverlay
            viewer={viewer}
            annotations={annotations}
            onAnnotationsChange={noop}
            canEdit={false}
            editMode={false}
            onEditModeChange={noop}
          />,
        )
      })

      return calls
    }

    it('applies save/translate/rotate/restore for a rotated rect', () => {
      const calls = renderAndCaptureCalls([makeAnnotation({ type: 'rect', rotation: 45 })])

      const saveIdx = calls.findIndex((c) => c.method === 'save')
      const translateIdx = calls.findIndex((c) => c.method === 'translate')
      const rotateIdx = calls.findIndex((c) => c.method === 'rotate')
      const restoreIdx = calls.findLastIndex((c) => c.method === 'restore')

      expect(saveIdx).toBeGreaterThanOrEqual(0)
      expect(translateIdx).toBeGreaterThan(saveIdx)
      expect(rotateIdx).toBeGreaterThan(translateIdx)
      expect(restoreIdx).toBeGreaterThan(rotateIdx)

      // Verify translate uses origin (topLeft), not center
      const translateCall = calls[translateIdx]
      expect(translateCall.args).toEqual([100, 100]) // topLeft.x, topLeft.y

      // Verify rotate receives 45° in radians
      const rotateCall = calls[rotateIdx]
      expect(rotateCall.args[0]).toBeCloseTo((45 * Math.PI) / 180, 5)
    })

    it('does not call rotate for a rect with no rotation', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({ type: 'rect' }), // no rotation field
      ])

      const rotateCalls = calls.filter((c) => c.method === 'rotate')
      expect(rotateCalls).toHaveLength(0)
    })

    it('does not draw presentation bounding boxes in view mode', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({ id: 'arrow', type: 'arrow', vpX2: 0.4, vpY2: 0.4 }),
        makeAnnotation({ id: 'text', type: 'text', text: 'No guide', vpFontSize: 0.02 }),
      ])

      expect(calls.filter((call) => call.method === 'setLineDash')).toHaveLength(0)
      expect(calls.filter((call) => call.method === 'strokeRect')).toHaveLength(0)
    })

    it('applies save/translate/rotate for a rotated ellipse', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'circle',
          vpWidth: 0.1,
          vpHeight: 0.2,
          rotation: 30,
        }),
      ])

      const saveIdx = calls.findIndex((c) => c.method === 'save')
      const translateIdx = calls.findIndex((c) => c.method === 'translate')
      const rotateIdx = calls.findIndex((c) => c.method === 'rotate')
      const ellipseIdx = calls.findIndex((c) => c.method === 'ellipse')
      const restoreIdx = calls.findLastIndex((c) => c.method === 'restore')

      expect(saveIdx).toBeGreaterThanOrEqual(0)
      expect(translateIdx).toBeGreaterThan(saveIdx)
      expect(rotateIdx).toBeGreaterThan(translateIdx)
      expect(ellipseIdx).toBeGreaterThan(rotateIdx)
      expect(restoreIdx).toBeGreaterThan(ellipseIdx)

      // Verify translate uses origin (topLeft)
      expect(calls[translateIdx].args).toEqual([100, 100])

      // Verify rotate receives 30° in radians
      expect(calls[rotateIdx].args[0]).toBeCloseTo((30 * Math.PI) / 180, 5)

      // Verify ellipse rotation parameter is 0 (rotation handled by ctx.rotate)
      const ellipseCall = calls[ellipseIdx]
      // ctx.ellipse(cx, cy, rx, ry, rotation, startAngle, endAngle)
      expect(ellipseCall.args[4]).toBe(0) // rotation param should be 0
    })

    it('renders ellipse with non-uniform radii from viewport dimensions', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'circle',
          vpWidth: 0.1,
          vpHeight: 0.2,
        }),
      ])

      const ellipseCall = calls.find((c) => c.method === 'ellipse')
      expect(ellipseCall).toBeDefined()
      // pw = 300 - 100 = 200, ph = 200 - 100 = 100
      // cx = pw/2 = 100, cy = ph/2 = 50, rx = |pw/2| = 100, ry = |ph/2| = 50
      // (based on our mocked pixelFromPoint returning (100,100) and (300,200))
      const [, , rx, ry] = ellipseCall!.args as number[]
      expect(rx).not.toBe(ry) // non-uniform = ellipse, not circle
    })

    it('applies save/translate/rotate for rotated text', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'text',
          text: 'Hello',
          vpFontSize: 0.02,
          rotation: 90,
        }),
      ])

      const saveIdx = calls.findIndex((c) => c.method === 'save')
      const translateIdx = calls.findIndex((c) => c.method === 'translate')
      const rotateIdx = calls.findIndex((c) => c.method === 'rotate')
      const fillTextIdx = calls.findIndex((c) => c.method === 'fillText')
      const restoreIdx = calls.findLastIndex((c) => c.method === 'restore')

      expect(saveIdx).toBeGreaterThanOrEqual(0)
      expect(translateIdx).toBeGreaterThan(saveIdx)
      expect(rotateIdx).toBeGreaterThan(translateIdx)
      expect(fillTextIdx).toBeGreaterThan(rotateIdx)
      expect(restoreIdx).toBeGreaterThan(fillTextIdx)

      // Verify translate uses origin (topLeft)
      expect(calls[translateIdx].args).toEqual([100, 100])

      // Verify rotate receives 90° in radians
      expect(calls[rotateIdx].args[0]).toBeCloseTo((90 * Math.PI) / 180, 5)

      // Verify fillText draws at local origin (0, fontSize), not offset from center
      const fillTextCall = calls[fillTextIdx]
      expect(fillTextCall.args[1]).toBe(0) // x = 0 (origin-based)
    })

    it('renders each line of multiline text with fabric line-height spacing', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'text',
          text: 'First line\nSecond line',
          vpFontSize: 0.02,
        }),
      ])

      const fillTextCalls = calls.filter((c) => c.method === 'fillText')

      expect(fillTextCalls).toHaveLength(2)
      expect(fillTextCalls[0].args).toEqual(['First line', 0, 20])
      expect(fillTextCalls[1].args).toEqual(['Second line', 0, 20 * 1.16 * 1.13 + 20])
    })

    it('renders arrow with moveTo/lineTo from start to end point', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'arrow',
          vpX2: 0.5,
          vpY2: 0.5,
        }),
      ])

      const moveToIdx = calls.findIndex((c) => c.method === 'moveTo')
      const lineToIdx = calls.findIndex((c) => c.method === 'lineTo')
      const strokeIdx = calls.findIndex((c) => c.method === 'stroke')

      expect(moveToIdx).toBeGreaterThanOrEqual(0)
      expect(lineToIdx).toBeGreaterThan(moveToIdx)
      expect(strokeIdx).toBeGreaterThan(lineToIdx)

      // Verify start point = first pixelFromPoint call (100, 100)
      expect(calls[moveToIdx].args).toEqual([100, 100])
      // Verify end point = second pixelFromPoint call (300, 200)
      expect(calls[lineToIdx].args).toEqual([300, 200])
    })

    it('applies save/translate/rotate for rotated link with underline', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'link',
          text: 'Example',
          url: 'https://example.com',
          vpFontSize: 0.02,
          rotation: 60,
        }),
      ])

      const rotateIdx = calls.findIndex((c) => c.method === 'rotate')
      expect(rotateIdx).toBeGreaterThanOrEqual(0)
      expect(calls[rotateIdx].args[0]).toBeCloseTo((60 * Math.PI) / 180, 5)

      // Verify underline moveTo starts at x=0 (origin-based)
      const moveToCall = calls.find((c) => c.method === 'moveTo')
      expect(moveToCall).toBeDefined()
      expect(moveToCall!.args[0]).toBe(0) // x = 0
    })

    it('renders multiline link underlines independently for each line', () => {
      const calls = renderAndCaptureCalls([
        makeAnnotation({
          type: 'link',
          text: 'First link\nSecond link',
          url: 'https://example.com',
          vpFontSize: 0.02,
        }),
      ])

      const fillTextCalls = calls.filter((c) => c.method === 'fillText')
      const moveToCalls = calls.filter((c) => c.method === 'moveTo')
      const lineToCalls = calls.filter((c) => c.method === 'lineTo')

      expect(fillTextCalls).toHaveLength(2)
      expect(fillTextCalls[0].args).toEqual(['First link', 0, 20])
      expect(fillTextCalls[1].args).toEqual(['Second link', 0, 20 * 1.16 * 1.13 + 20])
      expect(moveToCalls).toHaveLength(2)
      expect(lineToCalls).toHaveLength(2)
      expect(moveToCalls.map((call) => call.args)).toEqual([
        [0, 22],
        [0, 20 * 1.16 * 1.13 + 22],
      ])
      expect(lineToCalls.map((call) => call.args)).toEqual([
        [50, 22],
        [50, 20 * 1.16 * 1.13 + 22],
      ])
    })
  })
})
