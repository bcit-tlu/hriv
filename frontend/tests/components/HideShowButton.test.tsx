import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import HideShowButton from '../../src/components/HideShowButton'

describe('HideShowButton', () => {
  it('offers Hide on a visible item and toggles to hidden', async () => {
    const onToggle = vi.fn()
    render(<HideShowButton noun="Collection" hidden={false} onToggle={onToggle} />)
    // Label in Name: the accessible name starts with the visible label.
    const btn = screen.getByRole('button', { name: /^hide collection from students$/i })
    expect(btn).toHaveTextContent('Hide Collection')
    await userEvent.click(btn)
    expect(onToggle).toHaveBeenCalledWith(true)
  })

  it('offers Show on a hidden item and toggles to visible', async () => {
    const onToggle = vi.fn()
    render(<HideShowButton noun="Board" hidden onToggle={onToggle} />)
    const btn = screen.getByRole('button', { name: /^show board to students$/i })
    expect(btn).toHaveTextContent('Show Board')
    await userEvent.click(btn)
    expect(onToggle).toHaveBeenCalledWith(false)
  })

  it('reports a locked inherited state as a disabled reason label', () => {
    const onToggle = vi.fn()
    render(
      <HideShowButton
        noun="Image"
        hidden
        disabled
        disabledLabel="Hidden by Category"
        onToggle={onToggle}
      />,
    )
    const btn = screen.getByRole('button', { name: /^hidden by category$/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveTextContent('Hidden by Category')
  })

  it('greys without a reason label for a merely-blocked action', () => {
    // Private audience blocks Hide — plain disabled styling, normal label.
    render(<HideShowButton noun="Collection" hidden={false} disabled />)
    const btn = screen.getByRole('button', { name: /^hide collection from students$/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveTextContent('Hide Collection')
  })

  it('marks the hidden state with the inactive greyscale treatment', () => {
    render(<HideShowButton noun="Collection" hidden />)
    expect(screen.getByRole('button', { name: /^show collection to students$/i })).toHaveStyle({
      filter: 'grayscale(1)',
    })
  })
})
