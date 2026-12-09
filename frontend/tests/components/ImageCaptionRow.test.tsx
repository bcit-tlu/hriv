/**
 * Tests for ImageCaptionRow — the shared title + note + actions caption
 * used by the image view and both collection viewers.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ImageCaptionRow from '../../src/components/ImageCaptionRow'

const originalScrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth')
const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')

// The caption clamp is 1 line: it overflows horizontally (scrollWidth).
function stubOverflow() {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get: () => 500,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 100,
  })
}

afterEach(() => {
  for (const [prop, descriptor] of [
    ['scrollWidth', originalScrollWidth],
    ['clientWidth', originalClientWidth],
  ] as const) {
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, prop, descriptor)
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop]
    }
  }
})

describe('ImageCaptionRow', () => {
  it('renders the title as a level-2 heading', () => {
    render(<ImageCaptionRow name="Slice A" onShowNote={vi.fn()} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Slice A' })).toBeInTheDocument()
  })

  it('leads a hidden image title with the hidden badge', () => {
    render(<ImageCaptionRow name="Slice A" active={false} onShowNote={vi.fn()} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Slice A' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Hidden from students' })).toBeInTheDocument()
  })

  it('shows no hidden badge for an active image', () => {
    render(<ImageCaptionRow name="Slice A" onShowNote={vi.fn()} />)
    expect(screen.queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
  })

  it('shows a visible "Description:" label and the flattened note', () => {
    render(
      <ImageCaptionRow name="Slice A" description={'Line one.\nLine two.'} onShowNote={vi.fn()} />,
    )
    expect(screen.getByText('Description:')).toBeInTheDocument()
    expect(screen.getByText('Line one. Line two.')).toBeInTheDocument()
  })

  it('widens the gap between the title and the note only when a note shows', () => {
    const { unmount } = render(
      <ImageCaptionRow name="Slice A" description="A note" onShowNote={vi.fn()} />,
    )
    expect(screen.getByRole('heading', { level: 2 })).toHaveStyle({ marginRight: '32px' })
    unmount()

    for (const note of [undefined, '', '  \n  ']) {
      const { unmount: done } = render(
        <ImageCaptionRow name="Slice A" description={note} onShowNote={vi.fn()} />,
      )
      const title = screen.getByRole('heading', { level: 2 })
      expect(title).not.toHaveStyle({ marginRight: '32px' })
      done()
    }
  })

  it('treats a whitespace-only note as absent', () => {
    render(<ImageCaptionRow name="Slice A" description={'  \n  '} onShowNote={vi.fn()} />)
    expect(screen.queryByText(/^Description:/)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveStyle({ flex: '1' })
  })

  it('calls onShowNote from "…more" on overflow', () => {
    stubOverflow()
    const onShowNote = vi.fn()
    render(<ImageCaptionRow name="Slice A" description="A long note" onShowNote={onShowNote} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show full description' }))
    expect(onShowNote).toHaveBeenCalledTimes(1)
  })

  it('renders the end slot after the note', () => {
    render(
      <ImageCaptionRow
        name="Slice A"
        description="A note"
        onShowNote={vi.fn()}
        end={<button>Open image</button>}
      />,
    )
    const noteEl = screen.getByText('A note')
    const endEl = screen.getByRole('button', { name: 'Open image' })
    expect(noteEl.compareDocumentPosition(endEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
