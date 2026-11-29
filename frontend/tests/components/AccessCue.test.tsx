import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import AccessCue from '../../src/components/AccessCue'
import { ACCESS_LEVEL_LABELS, accessCueRenders, deriveAccessLevel } from '../../src/accessLevel'

describe('deriveAccessLevel', () => {
  it('returns the server access_level when present', () => {
    expect(
      deriveAccessLevel({ visibility: 'public', hidden: false, accessLevel: 'restricted' }),
    ).toBe('restricted')
  })

  it('derives private from a private visibility', () => {
    expect(deriveAccessLevel({ visibility: 'private' })).toBe('private')
    // A private row is never hidden — the flag cannot flip the level.
    expect(deriveAccessLevel({ visibility: 'private', hidden: true })).toBe('private')
  })

  it('derives hidden from the flag over any non-private audience', () => {
    expect(deriveAccessLevel({ visibility: 'public', hidden: true })).toBe('hidden')
    expect(deriveAccessLevel({ visibility: 'restricted', hidden: true })).toBe('hidden')
  })

  it('falls back to the stored audience otherwise', () => {
    expect(deriveAccessLevel({ visibility: 'public' })).toBe('public')
    expect(deriveAccessLevel({ visibility: 'restricted' })).toBe('restricted')
    // Boards carry no `hidden` field yet — omitting it must not throw.
    expect(deriveAccessLevel({ visibility: 'public', hidden: undefined })).toBe('public')
  })

  it('labels every level', () => {
    expect(Object.keys(ACCESS_LEVEL_LABELS).sort()).toEqual(
      ['hidden', 'private', 'public', 'restricted'].sort(),
    )
  })
})

describe('AccessCue — chip variant', () => {
  it('renders a grey lock chip for Private', () => {
    render(<AccessCue visibility="private" />)
    const cue = screen.getByTestId('access-cue')
    expect(cue).toHaveTextContent('Private')
    expect(cue.dataset.accessLevel).toBe('private')
    expect(cue.querySelector('.MuiChip-icon')).not.toBeNull()
  })

  it('renders a grey eye-off chip for Hidden', () => {
    render(<AccessCue visibility="public" hidden />)
    const cue = screen.getByTestId('access-cue')
    expect(cue).toHaveTextContent('Hidden')
    expect(cue.dataset.accessLevel).toBe('hidden')
  })

  it('renders the Restricted fallback chip when no scope chips carry it', () => {
    render(<AccessCue visibility="restricted" />)
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Restricted')
  })

  it('renders nothing for Restricted when program/group chips render beside it', () => {
    const { container } = render(<AccessCue visibility="restricted" hasScopeChips />)
    expect(container).toBeEmptyDOMElement()
    expect(accessCueRenders({ visibility: 'restricted', hasScopeChips: true })).toBe(false)
  })

  it('renders nothing for Public — no chip means no restriction of its own', () => {
    const { container } = render(<AccessCue visibility="public" />)
    expect(container).toBeEmptyDOMElement()
    expect(accessCueRenders({ visibility: 'public' })).toBe(false)
  })
})

describe('AccessCue — icon variant (compact)', () => {
  it.each([
    [{ visibility: 'private' }, 'Private'],
    [{ visibility: 'public', hidden: true }, 'Hidden'],
    [{ visibility: 'restricted' }, 'Restricted'],
  ] as const)('renders an accessible icon for %o', (props, label) => {
    render(<AccessCue variant="icon" {...props} />)
    // Informational-icon convention: a non-interactive role="img" span
    // carries the accessible name (query via getByLabelText).
    const icon = screen.getByLabelText(label)
    expect(icon).toHaveAttribute('role', 'img')
    expect(icon).toHaveAttribute('data-access-level')
  })

  it('renders nothing for Public', () => {
    const { container } = render(<AccessCue variant="icon" visibility="public" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for Restricted with scope chips beside it', () => {
    const { container } = render(<AccessCue variant="icon" visibility="restricted" hasScopeChips />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('AccessCue — student ownership rule (#1979)', () => {
  const student = { role: 'student' } as const

  it('shows the lock to a student on their own private item', () => {
    render(<AccessCue visibility="private" viewer={student} owned />)
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
  })

  it('shows the hidden cue to a student on their own curator-hidden item', () => {
    render(<AccessCue visibility="public" hidden viewer={student} owned />)
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Hidden')
  })

  it.each(['chip', 'icon'] as const)('renders no %s cue for a student non-owner', (variant) => {
    const { container } = render(
      <AccessCue variant={variant} visibility="private" viewer={student} owned={false} />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(accessCueRenders({ visibility: 'private', viewer: student, owned: false })).toBe(false)
  })

  it.each(['admin', 'instructor', 'staff'] as const)(
    'still shows the cue to %s viewers on items they do not own',
    (role) => {
      render(<AccessCue visibility="private" viewer={{ role }} owned={false} />)
      expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')
    },
  )
})
