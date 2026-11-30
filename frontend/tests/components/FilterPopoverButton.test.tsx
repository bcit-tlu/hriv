import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import FilterPopoverButton from '../../src/components/FilterPopoverButton'

describe('FilterPopoverButton', () => {
  it('opens and closes the menu panel from the trigger button', async () => {
    const user = userEvent.setup()

    render(
      <FilterPopoverButton label="Program">
        <div>Program options</div>
      </FilterPopoverButton>,
    )

    const trigger = screen.getByRole('button', { name: 'Program' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')

    await user.click(trigger)
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    expect(screen.getByText('Program options')).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    await user.click(trigger)
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
  })

  it('moves focus into the panel on keyboard open and back to the trigger on Escape or Tab', async () => {
    const user = userEvent.setup()
    render(
      <FilterPopoverButton label="Program">
        <button type="button">First option</button>
      </FilterPopoverButton>,
    )
    const trigger = screen.getByRole('button', { name: 'Program' })
    trigger.focus()

    await user.keyboard('{Enter}')
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'First option' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()

    await user.keyboard(' ')
    expect(screen.getByRole('button', { name: 'First option' })).toHaveFocus()
    await user.tab()
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
  })

  it('leaves focus on the trigger when opened with the pointer', async () => {
    const user = userEvent.setup()
    render(
      <FilterPopoverButton label="Program">
        <button type="button">First option</button>
      </FilterPopoverButton>,
    )
    await user.click(screen.getByRole('button', { name: 'Program' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Program' })).toHaveFocus()
  })

  it('shows the active-count badge when a filter is applied', () => {
    render(
      <FilterPopoverButton label="Program" activeCount={2}>
        <div>Program options</div>
      </FilterPopoverButton>,
    )

    expect(screen.getByText('2')).toBeInTheDocument()
  })
})
