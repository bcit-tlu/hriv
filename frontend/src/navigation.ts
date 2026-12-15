import type { CollectionDomain } from './api'

export const INVENTORY_PAGE = 'manage-collections'

export function inventoryDomainFromUrl(): CollectionDomain {
  const value = new URLSearchParams(window.location.search).get('domain')
  return value === 'personal' || value === 'all' ? value : 'course'
}

export type NavigationPage =
  'browse' | 'collections' | 'manage' | 'measurement' | 'people' | 'admin'
export type NavigationSection = 'primary' | 'manage' | 'account'
export type NavigationIcon =
  | 'home'
  | 'collections'
  | 'images'
  | 'categories'
  | 'programs'
  | 'groups'
  | 'measurement'
  | 'people'
  | 'admin'

export interface NavigationItem {
  id: string
  label: string
  section: NavigationSection
  icon: NavigationIcon
  page?: NavigationPage
  requiresEditContent?: boolean
  requiresManageUsers?: boolean
  requiresViewPeople?: boolean
  /** Hidden unless the deployment's `collections` feature flag is on. */
  requiresCollections?: boolean
  requiresInventory?: boolean
  /** Hidden once `collection_homes` replaces the tab with the My
   *  Collections page reached from the app bar (epic #2091, #2102). */
  hiddenUnderCollectionHomes?: boolean
}

/**
 * URL spelling of the one collections surface (epic #2091, #2102): the
 * internal page id stays `collections` either way, but the written query
 * param becomes `my-collections` once collection homes replace the tab with
 * the app-bar icon, so shared links name the page users see. Both spellings
 * parse back to the internal id.
 */
export function collectionsPageUrlParam(collectionHomesEnabled: boolean): string {
  return collectionHomesEnabled ? 'my-collections' : 'collections'
}

/** Map a `?page=` spelling to the internal page id — the inverse of
 *  `collectionsPageUrlParam`. Other page spellings pass through unchanged. */
export function parsePageParam(spelling: string): string {
  return spelling === 'my-collections' ? 'collections' : spelling
}

const navigationItems: readonly NavigationItem[] = [
  { id: 'home', label: 'Home', section: 'primary', icon: 'home', page: 'browse' },
  // Visible to every role (students included) — collections are a browsing
  // feature, not a management one; the API scopes what each caller can see.
  // Dark-launched: only rendered when the deployment enables collections.
  // One page since #1629 — sequence/synchronized became a type filter chip.
  {
    id: 'collections',
    label: 'Collections',
    section: 'primary',
    icon: 'collections',
    page: 'collections',
    requiresCollections: true,
    hiddenUnderCollectionHomes: true,
  },
  {
    id: 'images',
    label: 'Images',
    section: 'primary',
    icon: 'images',
    page: 'manage',
    requiresEditContent: true,
  },
  {
    id: 'categories',
    label: 'Categories',
    section: 'manage',
    icon: 'categories',
    requiresEditContent: true,
  },
  {
    id: INVENTORY_PAGE,
    label: 'Collections',
    section: 'manage',
    icon: 'collections',
    requiresInventory: true,
  },
  {
    id: 'programs',
    label: 'Programs',
    section: 'manage',
    icon: 'programs',
    requiresEditContent: true,
    requiresManageUsers: true,
  },
  {
    id: 'groups',
    label: 'Groups',
    section: 'manage',
    icon: 'groups',
    requiresEditContent: true,
  },
  {
    id: 'measurement',
    label: 'Measurement review',
    section: 'manage',
    icon: 'measurement',
    page: 'measurement',
    requiresEditContent: true,
  },
  {
    id: 'people',
    label: 'People',
    section: 'account',
    icon: 'people',
    page: 'people',
    requiresViewPeople: true,
  },
  {
    id: 'admin',
    label: 'Admin',
    section: 'account',
    icon: 'admin',
    page: 'admin',
    requiresManageUsers: true,
  },
]

export function getNavigationItems({
  canEditContent,
  canManageUsers,
  canViewPeople,
  collectionsEnabled,
  collectionHomesEnabled = false,
  inventoryEnabled = false,
}: {
  canEditContent: boolean
  canManageUsers: boolean
  canViewPeople: boolean
  collectionsEnabled: boolean
  collectionHomesEnabled?: boolean
  inventoryEnabled?: boolean
}): NavigationItem[] {
  return navigationItems.filter(
    (item) =>
      (!item.requiresEditContent || canEditContent) &&
      (!item.requiresManageUsers || canManageUsers) &&
      (!item.requiresViewPeople || canViewPeople) &&
      (!item.requiresCollections || collectionsEnabled) &&
      (!item.requiresInventory || inventoryEnabled) &&
      (!item.hiddenUnderCollectionHomes || !collectionHomesEnabled),
  )
}
