import { describe, it, expect } from 'vitest'
import { collectionsPageUrlParam, getNavigationItems, parsePageParam } from '../src/navigation'
import type { NavigationItem } from '../src/navigation'

const ALL_IDS = [
  'home',
  'collections',
  'images',
  'categories',
  'programs',
  'groups',
  'measurement',
  'people',
  'admin',
]

describe('getNavigationItems', () => {
  it('returns all items for admin (canEditContent + canManageUsers + canViewPeople)', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: true,
      canViewPeople: true,
    })
    expect(items.map((i) => i.id)).toEqual(ALL_IDS)
  })

  it('returns all items for instructor (canEditContent, no canManageUsers/canViewPeople)', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: false,
      canViewPeople: false,
    })
    const ids = items.map((i) => i.id)
    expect(ids).toContain('home')
    expect(ids).toContain('images')
    expect(ids).toContain('categories')
    expect(ids).toContain('groups')
    expect(ids).not.toContain('programs')
    expect(ids).not.toContain('people')
    expect(ids).not.toContain('admin')
  })

  it('returns only unrestricted items for student (no edit, no manage users, no people)', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: false,
    })
    const ids = items.map((i) => i.id)
    expect(ids).toEqual(['home', 'collections'])
  })

  it('returns the collections page + people for staff', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: true,
    })
    const ids = items.map((i) => i.id)
    expect(ids).toEqual(['home', 'collections', 'people'])
  })

  it('the unified collections item is a primary item for every role (#1629)', () => {
    for (const canEditContent of [true, false]) {
      for (const canManageUsers of [true, false]) {
        for (const canViewPeople of [true, false]) {
          const items = getNavigationItems({
            collectionsEnabled: true,
            canEditContent,
            canManageUsers,
            canViewPeople,
          })
          const item = items.find((i) => i.id === 'collections')
          expect(item).toBeDefined()
          expect(item?.section).toBe('primary')
          expect(item?.page).toBe('collections')
        }
      }
    }
  })

  it('staff sees no manage items (the collections table lives on the Collections page)', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: true,
    })
    const ids = items.map((i) => i.id)
    expect(ids).not.toContain('admin')
    expect(items.filter((i) => i.section === 'manage')).toEqual([])
  })

  it('includes manage-section items for instructor with correct sections', () => {
    const items = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: false,
      canViewPeople: false,
    })
    const manageItems = items.filter((i) => i.section === 'manage')
    expect(manageItems.map((i) => i.id).sort()).toEqual(['categories', 'groups', 'measurement'])
  })

  it('includes account-section items only for admin or staff', () => {
    const withoutManage = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: false,
      canViewPeople: false,
    })
    expect(withoutManage.filter((i) => i.section === 'account')).toEqual([])

    const withManage = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: true,
      canViewPeople: true,
    })
    const accountItems = withManage.filter((i) => i.section === 'account')
    expect(accountItems.map((i) => i.id)).toEqual(['people', 'admin'])

    const staff = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: true,
    })
    const staffAccount = staff.filter((i) => i.section === 'account')
    expect(staffAccount.map((i) => i.id)).toEqual(['people'])
  })

  it('preserves item ordering regardless of permissions', () => {
    const adminItems = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: true,
      canViewPeople: true,
    })
    const studentItems = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: false,
    })
    // Student items should be a prefix of admin items (all unrestricted items come first)
    expect(adminItems.slice(0, studentItems.length)).toEqual(studentItems)
  })

  it('each returned item satisfies the required permission gates', () => {
    const items: NavigationItem[] = getNavigationItems({
      collectionsEnabled: true,
      canEditContent: true,
      canManageUsers: false,
      canViewPeople: false,
    })
    for (const item of items) {
      if (item.requiresEditContent) {
        // canEditContent is true, so these are allowed
      }
      if (item.requiresManageUsers) {
        // canManageUsers is false, so these should not appear
        throw new Error(`Item ${item.id} should not be included without canManageUsers`)
      }
      if (item.requiresViewPeople) {
        // canViewPeople is false, so these should not appear
        throw new Error(`Item ${item.id} should not be included without canViewPeople`)
      }
    }
  })

  it('omits Collections for every role when the deployment flag is off', () => {
    const roles = [
      { canEditContent: true, canManageUsers: true, canViewPeople: true },
      { canEditContent: true, canManageUsers: false, canViewPeople: false },
      { canEditContent: false, canManageUsers: false, canViewPeople: true },
      { canEditContent: false, canManageUsers: false, canViewPeople: false },
    ]
    for (const caps of roles) {
      const ids = getNavigationItems({ ...caps, collectionsEnabled: false }).map((i) => i.id)
      expect(ids).not.toContain('collections')
      expect(ids[0]).toBe('home')
    }
    expect(
      getNavigationItems({
        canEditContent: false,
        canManageUsers: false,
        canViewPeople: false,
        collectionsEnabled: false,
      }).map((i) => i.id),
    ).toEqual(['home'])
  })

  it('omits the Collections tab for every role under collection homes (#2102)', () => {
    const roles = [
      { canEditContent: true, canManageUsers: true, canViewPeople: true },
      { canEditContent: true, canManageUsers: false, canViewPeople: false },
      { canEditContent: false, canManageUsers: false, canViewPeople: true },
      { canEditContent: false, canManageUsers: false, canViewPeople: false },
    ]
    for (const caps of roles) {
      const ids = getNavigationItems({
        ...caps,
        collectionsEnabled: true,
        collectionHomesEnabled: true,
      }).map((i) => i.id)
      // The surface still exists — it is reached from the app-bar icon, not the tabs.
      expect(ids).not.toContain('collections')
      expect(ids[0]).toBe('home')
    }
  })
})

describe('collections page URL aliasing (#2102)', () => {
  it('spells the written param my-collections only when collection homes are on', () => {
    expect(collectionsPageUrlParam(false)).toBe('collections')
    expect(collectionsPageUrlParam(true)).toBe('my-collections')
  })

  it('parses both spellings back to the internal page id', () => {
    expect(parsePageParam('collections')).toBe('collections')
    expect(parsePageParam('my-collections')).toBe('collections')
    expect(parsePageParam('browse')).toBe('browse')
  })
})
