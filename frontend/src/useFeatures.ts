import { createContext, useEffect, useState } from 'react'
import { fetchFeatures } from './api'
import { DEFAULT_FEATURES, type Features } from './types'

// Shared by the nested upload, move, bulk edit and restore destination pickers.
export const CollectionDomainsContext = createContext(false)

/**
 * Deployment feature flags (`GET /api/features`), fetched once per mount —
 * App calls this once and threads the result through props/context.
 *
 * Returns `null` until the response arrives so callers can distinguish
 * "unknown" from "off". A failed request resolves to `DEFAULT_FEATURES`
 * (everything off): a flaky backend must never reveal a dark-launched
 * surface. The backend enforces each flag independently (docs/collections.md).
 */
export function useFeatures(): Features | null {
  const [features, setFeatures] = useState<Features | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchFeatures()
      .then((data) => {
        if (!cancelled)
          setFeatures({
            markers: data.markers === true,
            collections: data.collections === true,
            collectionsStudentAccess: data.collections_student_access ?? true,
            collectionDomains: data.collections === true && data.collection_domains === true,
            collectionsHomeShelf: data.collections === true && data.collections_home_shelf === true,
            accessLevels: data.access_levels === true,
            collectionHomes: data.collection_homes === true,
          })
      })
      .catch(() => {
        if (!cancelled) setFeatures(DEFAULT_FEATURES)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return features
}
