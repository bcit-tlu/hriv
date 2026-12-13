/**
 * Unit tests for PreferencesDialog component.
 *
 * Covers:
 * 1. Theme toggle-button group renders Light / Dark / System options
 * 2. The current preference is marked selected
 * 3. Clicking an option invokes setPreference from useColorMode
 * 4. The "currently N mode" caption shows under the System preference only
 * 5. Close invokes onClose
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PreferencesDialog from '../../src/components/PreferencesDialog'
import * as useColorModeModule from '../../src/useColorMode'
import type { ColorModeContextValue } from '../../src/colorModeContext'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockUseColorMode(overrides: Partial<ColorModeContextValue> = {}) {
  const toggleMode = vi.fn()
  const setPreference = vi.fn()
  const value: ColorModeContextValue = {
    mode: 'light',
    preference: 'auto',
    setPreference,
    toggleMode,
    ...overrides,
  }
  vi.spyOn(useColorModeModule, 'useColorMode').mockReturnValue(value)
  return { toggleMode, setPreference, value }
}

function renderDialog() {
  const onClose = vi.fn()
  render(<PreferencesDialog open onClose={onClose} />)
  return { onClose }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PreferencesDialog', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the Theme picker with Light, Dark and System options', () => {
    mockUseColorMode()
    renderDialog()

    expect(screen.getByRole('dialog', { name: 'Preferences' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Light theme' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dark theme' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'System theme' })).toBeInTheDocument()
  })

  it.each([
    ['light', 'Light theme'],
    ['dark', 'Dark theme'],
    ['auto', 'System theme'],
  ] as const)('marks the %s preference selected', (preference, label) => {
    mockUseColorMode({ preference, mode: preference === 'auto' ? 'light' : preference })
    renderDialog()

    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
  })

  // The initial preference must differ from the clicked option — clicking the
  // selected button in an exclusive ToggleButtonGroup fires `null` (ignored).
  it.each([
    ['Light theme', 'light', 'auto'],
    ['Dark theme', 'dark', 'auto'],
    ['System theme', 'auto', 'light'],
  ] as const)('clicking %s calls setPreference with %s', async (label, expected, initial) => {
    const { setPreference } = mockUseColorMode({ preference: initial })
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByRole('button', { name: label }))
    expect(setPreference).toHaveBeenCalledWith(expected)
  })

  it('shows the resolved mode caption when preference is auto', () => {
    mockUseColorMode({ preference: 'auto', mode: 'dark' })
    renderDialog()
    expect(screen.getByText(/currently dark mode/)).toBeInTheDocument()
  })

  it('hides the caption for explicit preferences', () => {
    mockUseColorMode({ preference: 'light', mode: 'light' })
    renderDialog()
    expect(screen.queryByText(/currently .* mode/)).not.toBeInTheDocument()
  })

  it('invokes onClose when Close is clicked', async () => {
    mockUseColorMode()
    const { onClose } = renderDialog()
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders nothing when closed', () => {
    mockUseColorMode()
    render(<PreferencesDialog open={false} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
