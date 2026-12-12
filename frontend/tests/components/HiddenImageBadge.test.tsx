import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import HiddenImageBadge, { HIDDEN_IMAGE_BADGE_LABEL } from '../../src/components/HiddenImageBadge'

describe('HiddenImageBadge', () => {
  it('exposes an accessible name', () => {
    render(<HiddenImageBadge />)
    expect(screen.getByRole('img', { name: HIDDEN_IMAGE_BADGE_LABEL })).toBeInTheDocument()
  })

  it('sizes the disc from the size prop', () => {
    render(<HiddenImageBadge size={24} />)
    const badge = screen.getByTestId('hidden-image-badge')
    expect(badge).toHaveStyle({ width: '24px', height: '24px' })
  })
})
