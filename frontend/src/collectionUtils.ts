import type {
  ApiCollection,
  ApiCollectionOwner,
  ApiCollectionSummary,
  ApiImage,
  LinkedElsewhereImage,
} from './api'
import type { CollectionFormValues } from './components/CollectionEditDialog'
import type {
  Collection,
  CollectionOwner,
  CollectionScopeKind,
  CollectionSummary,
  CollectionType,
  CollectionVisibility,
  ImageItem,
  Role,
  User,
} from './types'

export const COLLECTION_TYPE_LABELS: Record<CollectionType, string> = {
  synchronized: 'Synchronized',
  sequence: 'Sequence',
}

// Show was confirmed for the destination, never for the old category.
// A failed move must leave the collection hidden. A category-only Undo
// would target a version superseded by the subsequent visibility PATCH.
export async function refileBeforeShow(
  record: Collection,
  categoryId: number,
  move?: (
    collection: CollectionSummary,
    categoryId: number,
    options: { snackbar: boolean },
  ) => Promise<Collection | Error | undefined>,
): Promise<Collection> {
  const moved = await move?.(record, categoryId, { snackbar: false })
  if (moved instanceof Error) throw moved
  if (!moved || moved.categoryId !== categoryId || !moved.hidden) {
    throw new Error('Could not confirm the new category. Reload the collection before showing it.')
  }
  return moved
}

/** Send the Course visibility choice explicitly, including to older servers
 * that default to Hidden. Personal creates must omit the key entirely. */
export function collectionCreateFields(values: CollectionFormValues) {
  return {
    name: values.name,
    description: values.description,
    type: values.type,
    visibility: values.visibility,
    ...(values.categoryId != null ? { category_id: values.categoryId } : {}),
    ...(values.categoryId != null || values.hidden ? { hidden: values.hidden } : {}),
    ...(values.visibility === 'restricted'
      ? { program_ids: values.programIds, group_ids: values.groupIds }
      : {}),
  }
}

export const COLLECTION_VISIBILITY_LABELS: Record<CollectionVisibility, string> = {
  private: 'Private',
  public: 'Public',
  restricted: 'Restricted',
}

export const COLLECTION_SCOPE_LABELS: Record<CollectionScopeKind, string> = {
  student: 'Student-curated',
  instructor_admin: 'Instructor/admin-curated',
}

/** Scope-facet bucket for a row: the student-curated marker vs every
 *  other curator kind. */
export function collectionScopeKind(
  row: Pick<CollectionSummary, 'studentCurated'>,
): CollectionScopeKind {
  return row.studentCurated ? 'student' : 'instructor_admin'
}

/** `synchronized` collections show up to this many images side by side (backend 422 above it). */
export const SYNCHRONIZED_MAX_IMAGES = 4

/** Student caps mirror backend/app/models.py (#1583). */
export const STUDENT_SEQUENCE_MAX_IMAGES = 20
export const STUDENT_MAX_COLLECTIONS_PER_TYPE = 10
export const COLLECTIONS_AT_CAP_TOOLTIP = `You've reached the limit of ${STUDENT_MAX_COLLECTIONS_PER_TYPE} collections of each type.`

export function collectionImageCap(
  type: CollectionType,
  role: Role | null | undefined,
): number | null {
  if (type === 'synchronized') return SYNCHRONIZED_MAX_IMAGES
  return role === 'student' ? STUDENT_SEQUENCE_MAX_IMAGES : null
}

export function collectionFullMessage(
  name: string,
  type: CollectionType,
  scope: 'selection' | 'image',
): string {
  const subject = scope === 'selection' ? 'selection' : 'image'
  if (type === 'synchronized') {
    return `Adding this ${subject} to "${name}" would exceed the ${SYNCHRONIZED_MAX_IMAGES}-image limit for synchronized collections.`
  }
  return `Adding this ${subject} to "${name}" would exceed the ${STUDENT_SEQUENCE_MAX_IMAGES}-image limit students have for sequence collections.`
}

export function ownedCollectionCounts(
  rows: CollectionSummary[],
  userId: number,
): Record<CollectionType, number> {
  const counts: Record<CollectionType, number> = { sequence: 0, synchronized: 0 }
  for (const row of rows) {
    if (row.owners.some((owner) => owner.kind === 'user' && owner.userId === userId)) {
      counts[row.type] += 1
    }
  }
  return counts
}

export function studentTypesAtCap(
  rows: CollectionSummary[],
  user: Pick<User, 'id' | 'role'> | null | undefined,
): Set<CollectionType> {
  if (user?.role !== 'student') return new Set()
  const counts = ownedCollectionCounts(rows, user.id)
  return new Set(
    (['sequence', 'synchronized'] as const).filter(
      (type) => counts[type] >= STUDENT_MAX_COLLECTIONS_PER_TYPE,
    ),
  )
}

/**
 * True when this collection reaches the caller only through the admin
 * opt-in (#1985): it is Private and the caller isn't an owner. Follow-up
 * requests on it — detail, writes — must keep `admin_access=true` or the
 * server 404s them.
 */
export function collectionNeedsAdminAccess(
  item: Pick<CollectionSummary, 'visibility' | 'owners'>,
  user: Pick<User, 'id' | 'program_ids'> | null | undefined,
): boolean {
  if (item.visibility !== 'private' || user == null) return false
  return !item.owners.some((owner) =>
    owner.kind === 'user' ? owner.userId === user.id : user.program_ids.includes(owner.programId),
  )
}

export function privateFilingWarning(privateCount = 1, total = 1): string {
  if (total > 1) {
    return `${privateCount} of the ${total} selected collections are Private. Private collections are only visible to their owners and can't be filed in a category.`
  }
  return 'This collection is Private — only its owners can see it, and it cannot be filed in a category. Remove the category or choose a different level.'
}

/** Students and staff may not use `restricted` visibility (API 403). */
export function canUseRestrictedVisibility(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'instructor'
}

export function apiCollectionOwnerToOwner(owner: ApiCollectionOwner): CollectionOwner | null {
  if (owner.user_id != null) {
    return {
      kind: 'user',
      userId: owner.user_id,
      name: owner.name,
      // The backend enum-constrains the value; absent on older payloads.
      role: (owner.role ?? undefined) as Role | undefined,
    }
  }
  if (owner.program_id != null) {
    return { kind: 'program', programId: owner.program_id, name: owner.name }
  }
  return null
}

export function apiCollectionSummaryToSummary(api: ApiCollectionSummary): CollectionSummary {
  return {
    id: api.id,
    name: api.name,
    description: api.description,
    type: api.type,
    visibility: api.visibility,
    hidden: api.hidden,
    accessLevel: api.access_level,
    owners: api.owners
      .map(apiCollectionOwnerToOwner)
      .filter((o): o is CollectionOwner => o != null),
    // `?? false`: the list response is ETag-cached, so a payload written by
    // an older API version may not carry the field.
    studentCurated: api.student_curated ?? false,
    homeEligible: api.home_eligible ?? undefined,
    imageCount: api.image_count,
    homedCount: api.homed_count ?? 0,
    linkedCount: api.linked_count ?? 0,
    coverThumb: api.cover_thumb,
    coverImageId: api.cover_image_id,
    hasCustomCover: api.has_custom_cover,
    coverBlank: api.cover_blank,
    version: api.version,
    categoryId: api.category_id,
    sortOrder: api.sort_order,
    programIds: api.program_ids,
    groupIds: api.group_ids,
    createdAt: api.created_at,
    updatedAt: api.updated_at,
    permissions: {
      canEdit: api.permissions.can_edit,
      canDelete: api.permissions.can_delete,
      canChangeScope: api.permissions.can_change_scope,
      canTransfer: api.permissions.can_transfer,
      canHide: api.permissions.can_hide,
    },
  }
}

export function apiImageToItem(img: ApiImage): ImageItem {
  return {
    id: img.id,
    name: img.name,
    thumb: img.thumb,
    tileSources: img.tile_sources,
    categoryId: img.category_id,
    homeCollectionId: img.home_collection_id ?? null,
    location:
      img.location != null
        ? {
            categoryPath: img.location.category_path,
            homeCollectionId: img.location.home_collection_id,
            homeCollectionName: img.location.home_collection_name,
            homeCollectionHidden: img.location.home_collection_hidden,
          }
        : null,
    copyright: img.copyright,
    description: img.description,
    instructorNote: img.instructor_note,
    active: img.active,
    sortOrder: img.sort_order,
    version: img.version,
    createdAt: img.created_at,
    updatedAt: img.updated_at,
    metadataExtra: img.metadata_extra,
    width: img.width,
    height: img.height,
    fileSize: img.file_size,
  }
}

export function apiCollectionToCollection(api: ApiCollection): Collection {
  return {
    ...apiCollectionSummaryToSummary(api),
    images: api.images.map((image) => ({
      ...apiImageToItem(image),
      ...(image.slot ? { slot: image.slot } : {}),
    })),
    viewportState: api.viewport_state,
    memberCount: api.member_count,
  }
}

/**
 * Home-capability mirror (epic #2091 rule 8) of the backend's
 * `home_eligibility_error`: only `sequence` collections owned by an admin or
 * instructor user (or by a program) that are not Private may hold images.
 * UX filtering only — the server re-validates on every write (422), and
 * homing additionally requires edit authority (403), so picker callers
 * should also check `permissions.canEdit`.
 */
export function canCollectionBeHome(
  row: Pick<CollectionSummary, 'type' | 'visibility' | 'owners' | 'homeEligible'>,
): boolean {
  if (row.type !== 'sequence') return false
  if (row.visibility === 'private') return false
  // Only the server knows whether a qualifying curator owner is active.
  if (row.homeEligible != null) return row.homeEligible
  return row.owners.some(
    (owner) =>
      owner.kind === 'program' ||
      (owner.kind === 'user' && (owner.role === 'admin' || owner.role === 'instructor')),
  )
}

/**
 * Compact "also linked in" summary for delete/convert confirmation copy
 * (#2099, #2101): up to three collection names the caller may view, then a
 * remainder count folding in the unviewable ones (`hidden_count` is
 * per-image, so it contributes a max rather than a sum).
 */
export function linkedElsewhereSummary(entries: LinkedElsewhereImage[]): string | null {
  if (entries.length === 0) return null
  const names: string[] = []
  let hidden = 0
  for (const entry of entries) {
    hidden = Math.max(hidden, entry.hidden_count)
    for (const c of entry.collections) {
      if (!names.includes(c.name)) names.push(c.name)
    }
  }
  const shown = names.slice(0, 3)
  const remainder = names.length - shown.length + hidden
  let text = shown.join(', ')
  if (remainder > 0) text += `${shown.length > 0 ? ', and ' : ''}${remainder} more`
  return text
}

/** Human-readable owner line for cards and the detail header. */
export function describeCollectionOwner(owner: CollectionOwner): string {
  return owner.kind === 'program' ? `${owner.name} (program)` : owner.name
}

/** Plural owner line (#1531): joins co-owner names; 'No owner' when orphaned. */
export function describeCollectionOwners(owners: CollectionOwner[]): string {
  if (owners.length === 0) return 'No owner'
  return owners.map(describeCollectionOwner).join(', ')
}

/**
 * Parse the `?collection={id}` deep link. Returns `null` when the parameter is
 * missing or not a positive integer.
 */
export function parseCollectionIdParam(search: string): number | null {
  const raw = new URLSearchParams(search).get('collection')
  if (raw == null || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * Parse the `?item={image_id}` sequence-position param (#1416). It is only
 * meaningful next to a valid `?collection=` param — a bare `?item=` returns
 * `null`. Returns `null` when missing or not a positive integer.
 */
export function parseCollectionItemParam(search: string): number | null {
  if (parseCollectionIdParam(search) == null) return null
  const raw = new URLSearchParams(search).get('item')
  if (raw == null || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * Whether a `?collection=` URL encodes a Browse origin (#1529, #1592):
 * `?cat=` carries a non-root scope and `?from=browse` marks the param-less
 * root (where `?cat=` cannot appear). False without a valid `?collection=`
 * param, so Collections-list deep links stay list-context.
 */
export function collectionLinkFromBrowse(search: string): boolean {
  if (parseCollectionIdParam(search) == null) return false
  const params = new URLSearchParams(search)
  return params.get('cat') != null || params.get('from') === 'browse'
}

export function parseCollectionSlotParam(search: string): number | null {
  if (parseCollectionIdParam(search) == null) return null
  const raw = new URLSearchParams(search).get('slot')
  if (raw == null || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}
