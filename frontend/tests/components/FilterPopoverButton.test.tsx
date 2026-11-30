import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import FilterOptionPanel from '../../src/components/FilterOptionPanel'
import FilterPopoverButton from '../../src/components/FilterPopoverButton'

describe('FilterPopoverButton', () => {
  // jsdom has no scrollIntoView; tests that stub it get the original (absent) back.
  const originalScrollIntoView = Element.prototype.scrollIntoView
  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
  })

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

  it('tabs between a search field and its results, closing only past either end', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    function Owner() {
      const [selected, setSelected] = useState<string[]>([])
      return (
        <FilterPopoverButton label="Owner">
          <FilterOptionPanel
            multiple={false}
            searchPlaceholder="Search owners"
            options={[
              { value: 'ada', label: 'Ada' },
              { value: 'bo', label: 'Bo' },
            ]}
            selectedValues={selected}
            onChange={(values) => {
              onChange(values)
              setSelected(values)
            }}
          />
        </FilterPopoverButton>
      )
    }
    render(<Owner />)
    const trigger = screen.getByRole('button', { name: 'Owner' })
    trigger.focus()

    await user.keyboard('{Enter}')
    expect(screen.getByRole('textbox', { name: 'Search owners' })).toHaveFocus()
    await user.keyboard('Ada')
    await user.tab()
    expect(screen.getByRole('menuitemradio', { name: 'Ada' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith(['ada'])
    await user.tab({ shift: true })
    expect(screen.getByRole('textbox', { name: 'Search owners' })).toHaveFocus()
    await user.tab({ shift: true })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('scrolls the focused selection into view in a long list', async () => {
    const user = userEvent.setup()
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(
      <FilterPopoverButton label="Category">
        <FilterOptionPanel
          options={[
            { value: 'a', label: 'Anatomy' },
            { value: 'z', label: 'Zoology' },
          ]}
          selectedValues={['z']}
          onChange={() => {}}
        />
      </FilterPopoverButton>,
    )
    screen.getByRole('button', { name: 'Category' }).focus()
    await user.keyboard('{Enter}')
    const zoology = screen.getByRole('menuitemcheckbox', { name: 'Zoology' })
    expect(zoology).toHaveFocus()
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }))
    expect(scrollIntoView.mock.contexts).toContain(zoology)
  })

  it("closes on Tab after a click focuses the last option's radio input", async () => {
    const user = userEvent.setup()
    render(
      <FilterPopoverButton label="Hidden">
        <FilterOptionPanel
          multiple={false}
          options={[
            { value: 'hidden', label: 'Hidden only' },
            { value: 'shown', label: 'Shown only' },
          ]}
          selectedValues={[]}
          onChange={() => {}}
        />
      </FilterPopoverButton>,
    )
    await user.click(screen.getByRole('button', { name: 'Hidden' }))
    const radios = screen.getAllByRole('radio')
    radios[radios.length - 1].focus()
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
