import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

  it('shows the active-count badge when a filter is applied', () => {
    render(
      <FilterPopoverButton label="Program" activeCount={2}>
        <div>Program options</div>
      </FilterPopoverButton>,
    )

    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('moves focus to the first option on open and back on Escape', async () => {
    const user = userEvent.setup()
    render(
      <FilterPopoverButton label="Program">
        <div role="menuitemcheckbox" tabIndex={0}>
          one
        </div>
      </FilterPopoverButton>,
    )
    const trigger = screen.getByRole('button', { name: 'Program' })
    trigger.focus()
    await user.keyboard('{Enter}')
    const option = await screen.findByRole('menuitemcheckbox')
    await waitFor(() => expect(option).toHaveFocus())
    fireEvent.keyDown(option, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('closes on Tab and resumes page tab order after the trigger', async () => {
    const user = userEvent.setup()
    render(
      <>
        <FilterPopoverButton label="Program">
          <div role="menuitemcheckbox" tabIndex={0}>
            one
          </div>
        </FilterPopoverButton>
        <button>after</button>
      </>,
    )
    const trigger = screen.getByRole('button', { name: 'Program' })
    trigger.focus()
    await user.keyboard('{Enter}')
    const option = await screen.findByRole('menuitemcheckbox')
    await waitFor(() => expect(option).toHaveFocus())
    fireEvent.keyDown(option, { key: 'Tab' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus()

    // Shift+Tab out of an open menu goes back to the trigger.
    trigger.focus()
    await user.keyboard('{Enter}')
    const reopened = await screen.findByRole('menuitemcheckbox')
    await waitFor(() => expect(reopened).toHaveFocus())
    fireEvent.keyDown(reopened, { key: 'Tab', shiftKey: true })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})
