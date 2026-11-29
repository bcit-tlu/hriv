import { useEffect, useState } from 'react'
import { fetchFeatures } from './api'
import { DEFAULT_FEATURES, type Features } from './types'

/**
 * Deployment feature flags (`GET /api/features`), fetched once per mount —
 * or lazily, when `enabled` flips true, for surfaces that stay mounted
 * closed (always-rendered dialogs like CollectionEditDialog, #1982).
 *
 * Returns `null` until the response arrives so callers can distinguish
 * "unknown" from "off". A failed request resolves to `DEFAULT_FEATURES`
 * (everything off): a flaky backend must never reveal a dark-launched
 * surface. The backend enforces each flag independently (docs/collections.md).
 */
export function useFeatures(enabled = true): Features | null {
  const [features, setFeatures] = useState<Features | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetchFeatures()
      .then((data) => {
        if (!cancelled)
          setFeatures({
            markers: data.markers === true,
            collections: data.collections === true,
            collectionsStudentAccess: data.collections_student_access ?? true,
            collectionsHomeShelf: data.collections === true && data.collections_home_shelf === true,
            accessLevels: data.access_levels === true,
          })
      })
      .catch(() => {
        if (!cancelled) setFeatures(DEFAULT_FEATURES)
      })
    return () => {
      cancelled = true
    }
  }, [enabled])

  return features
}
