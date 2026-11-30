import { memberSlotInput } from './collectionMembers'
import type { CollectionSources } from './api'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createCollection,
  fetchCollection,
  fetchCollections,
  replaceCollectionImages,
  userMessage,
} from './api'
import type { CollectionFilters } from './api'
import {
  apiCollectionSummaryToSummary,
  apiCollectionToCollection,
  collectionImageCap,
} from './collectionUtils'
import type { CollectionFormValues } from './components/CollectionEditDialog'
import type { Collection, CollectionSummary, Role } from './types'

export type AddToCollectionResult =
  | { status: 'added'; collection: Collection; addedCount: number }
  | { status: 'already'; collection: Collection }
  | { status: 'full'; collection: Collection }

/** Whether `imageIds` still fit under the caller's collection capacity. */
export function fitsCollectionCapacity(
  collection: Pick<CollectionSummary, 'type'>,
  currentCount: number,
  imageIds: readonly number[],
  role?: Role | null,
): boolean {
  const cap = collectionImageCap(collection.type, role)
  return cap == null || currentCount + imageIds.length <= cap
}

/**
 * Append `imageIds` to a collection. The member list is fetched first so the
 * whole-replace `PUT /images` never drops images added by someone else and
 * the collection's `version` is current. Already-present ids are skipped;
 * when none remain the call is a no-op (`already`).
 * Hidden members reserve slots; for students, `member_count ≤ visible + 1`,
 * so the backend 422 remains authoritative.
 */
export async function addImagesToCollection(
  collectionId: number,
  imageIds: readonly number[],
  role?: Role | null,
  markersEnabled = false,
  adminAccess?: boolean,
): Promise<AddToCollectionResult> {
  const current = apiCollectionToCollection(await fetchCollection(collectionId, adminAccess))
  const existing = current.images.map((img) => img.id)
  const missing = Array.from(new Set(imageIds)).filter((id) => !existing.includes(id))
  if (missing.length === 0) return { status: 'already', collection: current }
  const hiddenCount = Math.max(0, current.memberCount - current.images.length)
  if (!fitsCollectionCapacity(current, existing.length + hiddenCount, missing, role)) {
    return { status: 'full', collection: current }
  }
  const updated = await replaceCollectionImages(
    collectionId,
    {
      ...(markersEnabled
        ? {
            slots: [
              ...current.images.map(memberSlotInput),
              ...missing.map((id) => ({ image_id: id })),
            ],
          }
        : { image_ids: [...existing, ...missing] }),
      version: current.version,
    },
    adminAccess,
  )
  return {
    status: 'added',
    collection: apiCollectionToCollection(updated),
    addedCount: missing.length,
  }
}

/**
 * Remove `imageIds` from a collection's member list — the undo path for the
 * Browse drop-add gesture (#1530). When `base` (the record returned by the
 * add being undone) is supplied, the whole-replace `PUT /images` carries its
 * `version`, so any intervening write to the collection — membership or
 * otherwise — 409s instead of silently rebasing over it (the undo surfaces
 * an error snackbar), matching the move-undo convention.
 * Without `base` the current record is fetched first, giving lenient
 * "remove from latest" semantics. Ids that are not members are ignored;
 * when nothing is removed the PUT is skipped.
 */
export async function removeImagesFromCollection(
  collectionId: number,
  imageIds: readonly number[],
  base?: Collection,
  markersEnabled = false,
  adminAccess?: boolean,
): Promise<Collection> {
  const current =
    base ?? apiCollectionToCollection(await fetchCollection(collectionId, adminAccess))
  const drop = new Set(imageIds)
  const keep = current.images.filter((img) => !drop.has(img.id))
  if (keep.length === current.images.length) return current
  return apiCollectionToCollection(
    await replaceCollectionImages(
      collectionId,
      {
        ...(markersEnabled
          ? { slots: keep.map(memberSlotInput) }
          : { image_ids: keep.map((img) => img.id) }),
        version: current.version,
      },
      adminAccess,
    ),
  )
}

/** Create a collection that starts with `imageIds` (in order, de-duplicated). */
export async function createCollectionWithImages(
  values: CollectionFormValues,
  imageIds: readonly number[],
  markersEnabled = false,
): Promise<Collection> {
  return apiCollectionToCollection(
    await createCollection({
      name: values.name,
      description: values.description,
      type: values.type,
      visibility: values.visibility,
      // A set hide flag must ride the create — dropping it would publish a
      // curator's Hidden-by-default draft to students.
      ...(values.hidden ? { hidden: true } : {}),
      ...(values.categoryId != null ? { category_id: values.categoryId } : {}),
      ...(markersEnabled
        ? { slots: Array.from(new Set(imageIds)).map((id) => ({ image_id: id })) }
        : { image_ids: Array.from(new Set(imageIds)) }),
      ...(values.visibility === 'restricted'
        ? { program_ids: values.programIds, group_ids: values.groupIds }
        : {}),
    }),
  )
}

/**
 * Collections the caller may see, loaded on each `enabled` false → true
 * transition (modal open). The list endpoint is already access-filtered by
 * the backend, so no client-side visibility filtering happens here.
 */
export function useVisibleCollections(enabled: boolean, filters?: CollectionFilters) {
  const [collections, setCollections] = useState<CollectionSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadSeq = useRef(0)
  // Latest filter set by ref so callers may pass an inline object without
  // defeating the load callback's memoization; filters don't change across
  // a single dialog/modal lifecycle.
  const filtersRef = useRef(filters)
  useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    setError(null)
    try {
      const rows = ((await fetchCollections(filtersRef.current)) ?? []).map(
        apiCollectionSummaryToSummary,
      )
      if (seq !== loadSeq.current) return
      setCollections(rows)
    } catch (err) {
      if (seq !== loadSeq.current) return
      // A failed refresh must not keep serving deleted/inaccessible rows.
      setCollections([])
      setError(userMessage(err, 'Failed to load collections.'))
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [])

  const prevEnabled = useRef(false)
  useEffect(() => {
    if (enabled && !prevEnabled.current) {
      void load()
    }
    prevEnabled.current = enabled
  }, [enabled, load])

  return { collections, loading, error, reload: load }
}

/**
 * Collections the caller may add images to (`permissions.can_edit`), loaded
 * on each `enabled` false → true transition (dialog open).
 */
export function useEditableCollections(enabled: boolean) {
  const { collections, ...rest } = useVisibleCollections(enabled)
  const editable = useMemo(() => collections.filter((c) => c.permissions.canEdit), [collections])
  return { collections: editable, ...rest }
}

export async function createCollectionFromSources(
  values: CollectionFormValues,
  sources: CollectionSources,
  adminAccess?: boolean,
): Promise<Collection> {
  return apiCollectionToCollection(
    await createCollection(
      {
        name: values.name,
        description: values.description,
        type: values.type,
        visibility: values.visibility,
        ...(values.hidden ? { hidden: true } : {}),
        ...(values.categoryId != null ? { category_id: values.categoryId } : {}),
        ...(values.visibility === 'restricted'
          ? { program_ids: values.programIds, group_ids: values.groupIds }
          : {}),
        ...sources,
      },
      adminAccess,
    ),
  )
}

export async function addSourcesToCollection(
  collectionId: number,
  sources: CollectionSources,
  adminAccess?: boolean,
): Promise<Collection> {
  const current = apiCollectionToCollection(await fetchCollection(collectionId, adminAccess))
  return apiCollectionToCollection(
    await replaceCollectionImages(
      collectionId,
      {
        ...sources,
        slots: [...current.images.map(memberSlotInput), ...(sources.slots ?? [])],
        version: current.version,
      },
      adminAccess,
    ),
  )
}
