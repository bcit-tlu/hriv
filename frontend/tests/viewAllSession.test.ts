import { beforeEach, describe, expect, it } from 'vitest'
import { clearViewAllSession, readViewAllSession, writeViewAllSession } from '../src/viewAllSession'

// #1985 — the admin view-all opt-in lives in a module slot: page remounts
// (Browser Back) restore it, session-end clears it, and it never crosses
// accounts.
describe('viewAllSession (#1985)', () => {
  beforeEach(() => clearViewAllSession())

  it('restores the opt-in across remounts for the same user', () => {
    writeViewAllSession(9, true)
    expect(readViewAllSession(9)).toBe(true)
  })

  it('defaults to off for a fresh session', () => {
    expect(readViewAllSession(9)).toBe(false)
    expect(readViewAllSession(undefined)).toBe(false)
  })

  it('never leaks the opt-in across accounts', () => {
    writeViewAllSession(9, true)
    expect(readViewAllSession(4)).toBe(false)
  })

  it('drops the opt-in when the session is cleared', () => {
    writeViewAllSession(9, true)
    clearViewAllSession()
    expect(readViewAllSession(9)).toBe(false)
  })
})
