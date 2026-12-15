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
 *
 * The feed is keyed to `userId`: rows fetched for one account are never
 * rendered for another — logout/login is state-only in this SPA, so without
 * the keying a Private collection's summary could outlive its session on
 * the page (#2102 review). The same masking covers the error surface.
 */
export function useMyCollectionsShelf(
  enabled: boolean,
  limit?: number,
  userId?: number | null,
  domain?: 'personal',
): {
  collections: CollectionSummary[] | null
  reload: () => void
  /** True when the latest fetch failed — the My Collections page surfaces
   *  this instead of a misleading "no collections yet" (#2102). */
  error: boolean
} {
  const [feed, setFeed] = useState<{
    userId: number | null
    rows: CollectionSummary[]
    error: boolean
  } | null>(null)
  const [epoch, setEpoch] = useState(0)
  const reload = useCallback(() => setEpoch((e) => e + 1), [])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const owner = userId ?? null
    fetchCollections({ mine: true, limit, domain })
      .then((rows) => {
        // A revalidated 304 resolves `undefined` — treat a non-array as a
        // no-op so the loaded shelf is not blanked by a partial read (#1892).
        if (!cancelled && Array.isArray(rows)) {
          setFeed({ userId: owner, rows: rows.map(apiCollectionSummaryToSummary), error: false })
        }
      })
      .catch(() => {
        if (!cancelled) setFeed({ userId: owner, rows: [], error: true })
      })
    return () => {
      cancelled = true
    }
  }, [enabled, epoch, limit, userId, domain])

  const mine = enabled && feed != null && feed.userId === (userId ?? null) ? feed : null
  return { collections: mine?.rows ?? null, reload, error: mine?.error ?? false }
}
