import { useCallback, useEffect, useState } from 'react'
import { fetchCollections } from './api'
import { apiCollectionSummaryToSummary } from './collectionUtils'
import type { CollectionSummary } from './types'

/**
 * The feed refetches whenever Browse enables it, including after returning
 * from another page. `reload()` covers in-place mutations, refreshing behind
 * the current rows so the drawer does not disappear while a request is pending.
 *
 * `limit` caps the rows (the drawer's eight-card slice); pass `undefined`
 * for the full owned set — the My Collections page sections (#2102) list
 * everything the caller owns.
 */
export function useMyCollectionsShelf(
  enabled: boolean,
  limit?: number,
): {
  collections: CollectionSummary[] | null
  reload: () => void
  /** True when the latest fetch failed — the My Collections page surfaces
   *  this instead of a misleading "no collections yet" (#2102). */
  error: boolean
} {
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null)
  const [error, setError] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const reload = useCallback(() => setEpoch((e) => e + 1), [])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetchCollections({ mine: true, limit })
      .then((rows) => {
        // A revalidated 304 resolves `undefined` — treat a non-array as a
        // no-op so the loaded shelf is not blanked by a partial read (#1892).
        if (!cancelled && Array.isArray(rows)) {
          setCollections(rows.map(apiCollectionSummaryToSummary))
          setError(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCollections([])
          setError(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [enabled, epoch, limit])

  return { collections: enabled ? collections : null, reload, error: enabled && error }
}
