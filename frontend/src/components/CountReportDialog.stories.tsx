import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import CountReportDialog, { type CountReportDialogProps } from './CountReportDialog'
import type { ApiCountObject } from '../api'
import { circlePolygon, countGroups, visibleObjects, type CountObject } from '../countAdjust'

function roundPolygon(cx: number, cy: number, r: number): [number, number][] {
  return Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2
    const rr = r * (0.9 + 0.1 * Math.sin(a * 3))
    return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]
  })
}

// Deterministic pseudo-grid of objects, grouped by size tier.
const OBJECTS: ApiCountObject[] = Array.from({ length: 45 }, (_, i) => {
  const col = i % 9
  const row = Math.floor(i / 9)
  const group = i % 17 === 0 ? 2 : i % 4 === 0 ? 1 : 0
  const r = group === 0 ? 9 : group === 1 ? 14 : 19
  const cx = 40 + col * 68 + ((i * 13) % 17) - 8
  const cy = 36 + row * 58 + ((i * 7) % 13) - 6
  return {
    group,
    centroid: [cx, cy] as [number, number],
    polygon: roundPolygon(cx, cy, r),
  }
})

const GROUPS = [
  { group: 0, count: 30 },
  { group: 1, count: 12 },
  { group: 2, count: 3 },
]

// Inline SVG "specimen" — deterministic placeholder, no photo asset.
const PREVIEW =
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="620" height="300" viewBox="0 0 620 300">` +
      `<rect width="620" height="300" fill="#d9b8c4"/>` +
      Array.from({ length: 45 }, (_, i) => {
        const col = i % 9
        const row = Math.floor(i / 9)
        const group = i % 17 === 0 ? 2 : i % 4 === 0 ? 1 : 0
        const r = group === 0 ? 9 : group === 1 ? 14 : 19
        const cx = 40 + col * 68 + ((i * 13) % 17) - 8
        const cy = 36 + row * 58 + ((i * 7) % 13) - 6
        return (
          `<circle cx="${cx}" cy="${cy}" r="${r * 0.85}" fill="${group === 2 ? '#7a4a8c' : group === 1 ? '#96597a' : '#5a2a55'}"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${r * 0.85}" fill="none" stroke="#3d1f3a" stroke-width="1.5"/>`
        )
      }).join('') +
      `</svg>`,
  )

const meta = {
  title: 'Components/CountReportDialog',
  component: CountReportDialog,
  args: {
    open: true,
    onClose: () => {},
    label: 'Selection 2',
    mode: 'cells',
    selection: { x: 100, y: 50, width: 620, height: 300 },
    preview: PREVIEW,
    onLearnMore: () => {},
  },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof CountReportDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  args: {
    total: 45,
    groups: GROUPS,
    objects: OBJECTS,
  },
}

export const NoObjects: Story = {
  args: {
    total: 0,
    groups: [],
    objects: [],
  },
}

// #1746: adjust mode — the report opens in it. Two outlines removed
// (not drawn, #1977), one user-drawn circle appended; the legend and
// chip show the adjusted counts.
export const AdjustMode: Story = {
  args: {
    total: 44,
    groups: [
      { group: 0, count: 29 },
      { group: 1, count: 13 },
      { group: 2, count: 2 },
    ],
    objects: OBJECTS,
    removed: [3, 17],
    added: [
      {
        group: 1,
        centroid: [520, 250],
        polygon: circlePolygon(520, 250, 15),
        manual: true,
      },
    ],
    onToggleObject: () => {},
    onAddObject: () => {},
    onResetAdjustments: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    // The dialog fades in from opacity 0; wait for it to finish.
    await waitFor(() =>
      expect(
        canvas.getByText(/Click an outline to remove it — Reset returns to the original count/),
      ).toBeVisible(),
    )
    // Real browser hit test (#1977): a removed outline must not catch clicks,
    // so the drawing area — not an outline — sits under its centre.
    const doc = canvasElement.ownerDocument
    const svg = doc.querySelector<SVGSVGElement>('svg[data-count-outlines]')
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) throw new Error('Count outlines SVG not rendered')
    const hitAt = ([x, y]: [number, number]) => {
      const pt = new DOMPoint(x, y).matrixTransform(ctm)
      return doc.elementFromPoint(pt.x, pt.y)
    }
    // OBJECTS[17] is removed and centred inside the selection (OBJECTS[3] is clipped out).
    const removedHit = hitAt(OBJECTS[17].centroid)
    await expect(removedHit?.closest('[data-count-object]')).toBeNull()
    await expect(removedHit?.closest('svg[data-count-outlines]')).toBe(svg)
    // Control: a kept outline still catches clicks at its centre.
    await expect(hitAt(OBJECTS[12].centroid)?.closest('[data-count-object]')).toHaveAttribute(
      'data-count-object',
      '12',
    )
  },
}

/** Owns the adjustments like SelectionCountLayer, so counts update live. */
function PlaygroundDialog(args: CountReportDialogProps) {
  const [removed, setRemoved] = useState<number[]>([])
  const [added, setAdded] = useState<CountObject[]>([])
  const visible = visibleObjects(args.objects, added, removed)
  return (
    <CountReportDialog
      {...args}
      total={visible.length}
      groups={countGroups(visible)}
      removed={removed}
      added={added}
      onToggleObject={(i) => setRemoved((prev) => [...prev, i])}
      onAddObject={(obj) => setAdded((prev) => [...prev, { ...obj, manual: true }])}
      onResetAdjustments={() => {
        setRemoved([])
        setAdded([])
      }}
    />
  )
}

// #1996: a working report to try the group chips — pick a group to show only
// its outlines, then click or drag on the image to add to that group.
export const Playground: Story = {
  args: {
    total: 45,
    groups: GROUPS,
    objects: OBJECTS,
  },
  render: (args) => <PlaygroundDialog {...args} />,
  parameters: {
    // Interactive twin of AdjustMode: same first frame, so no extra snapshot.
    chromatic: { disableSnapshot: true },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const group3 = await canvas.findByRole('button', { name: 'Group 3 · 3' })
    await waitFor(() => expect(group3).toBeVisible())
    await userEvent.click(group3)
    await expect(group3).toHaveAttribute('aria-pressed', 'true')
    await expect(canvas.getByText('3 of 45 · Group 3')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'All groups' }))
  },
}
