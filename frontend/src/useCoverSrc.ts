import { useEffect, useEffectEvent, useState } from 'react'
import { fetchCustomCover } from './api'

/** Only standalone covers need an authorized fetch. Leave member thumbnails
 * and local upload previews on their normal browser loading path. */
export function useCoverSrc(src?: string | null, onError?: () => void): string | undefined {
  const reference = src?.startsWith('/api/covers/') ? src : null
  const [loaded, setLoaded] = useState<{ reference: string; url: string }>()
  const failed = useEffectEvent((request: string) => {
    if (request === reference) onError?.()
  })

  useEffect(() => {
    if (!reference) return
    const controller = new AbortController()
    let url: string | undefined
    fetchCustomCover(reference, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setLoaded({ reference, url })
      })
      .catch(() => {
        if (!controller.signal.aborted) failed(reference)
      })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [reference])

  if (!reference) return src ?? undefined
  return loaded?.reference === reference ? loaded.url : undefined
}
