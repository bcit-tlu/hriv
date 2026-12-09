import { fireEvent, render, screen } from '@testing-library/react'
import { createTheme } from '@mui/material/styles'
import { describe, expect, it, vi } from 'vitest'
import MarkerCalloutCard from '../../src/components/MarkerCalloutCard'
import { markerAccentColor } from '../../src/theme'

describe('MarkerCalloutCard', () => {
  it('renders title and description and reports Edit and Favourite', () => {
    const edit = vi.fn()
    const favourite = vi.fn()
    render(
      <MarkerCalloutCard
        title="Rose window"
        description="Look closely."
        favourite
        canEdit
        onEdit={edit}
        onToggleFavourite={favourite}
      />,
    )
    expect(screen.getByText('Rose window')).toBeInTheDocument()
    expect(screen.getByText('Look closely.')).toBeInTheDocument()
    const star = screen.getByRole('button', { name: 'Favourite' })
    expect(star).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(star)
    expect(favourite).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Rose window' }))
    expect(edit).toHaveBeenCalledOnce()
  })
  it('hides Edit for read-only Markers and in full-page, and the star without a handler', () => {
    const { rerender } = render(<MarkerCalloutCard title="Rose window" canEdit={false} />)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<MarkerCalloutCard title="Rose window" canEdit fullPage onEdit={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Edit Rose window' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Favourite' })).toBeNull()
    rerender(
      <MarkerCalloutCard
        title="Rose window"
        canEdit
        onEdit={() => {}}
        onToggleFavourite={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: 'Edit Rose window' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
  it('tints the on-star in the marker accent colour with no disc face', () => {
    const { rerender } = render(
      <MarkerCalloutCard title="Rose window" onToggleFavourite={() => {}} />,
    )
    const star = screen.getByRole('button', { name: 'Favourite' })
    expect(star.querySelector('[data-testid="StarBorderIcon"]')).toBeInTheDocument()
    expect(star).not.toHaveStyle('background-color: rgb(183, 28, 28)')
    rerender(<MarkerCalloutCard title="Rose window" favourite onToggleFavourite={() => {}} />)
    expect(star.querySelector('[data-testid="StarIcon"]')).toHaveStyle({
      color: markerAccentColor(createTheme()),
    })
  })
  it('marks itself as canvas chrome', () => {
    const { container } = render(<MarkerCalloutCard title="Rose window" />)
    expect(container.firstChild).toHaveAttribute('data-hriv-canvas-ui')
  })
})
