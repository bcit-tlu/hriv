import Link from '@mui/material/Link'
import CollectionsIcon from '@mui/icons-material/Collections'

/** Plain clicks stay in-app. Keep a real destination for copy, modified and middle clicks. */
export default function CollectionLink({
  id,
  name,
  onOpenCollection,
  underline = 'hover',
  home = false,
}: {
  id: number
  name: string
  onOpenCollection?: (id: number) => void
  underline?: 'always' | 'hover'
  home?: boolean
}) {
  return (
    <Link
      href={`${window.location.pathname}?collection=${id}`}
      underline={underline}
      title={home ? `Collection: ${name}` : undefined}
      onClick={(e) => {
        if (home) e.stopPropagation()
        if (!onOpenCollection || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
          return
        e.preventDefault()
        onOpenCollection(id)
      }}
    >
      {home && (
        <CollectionsIcon sx={{ fontSize: '1.1em', verticalAlign: 'text-bottom', mr: 0.5 }} />
      )}
      {name}
    </Link>
  )
}
