import Link from '@mui/material/Link'

/** Plain clicks stay in-app. Keep a real destination for copy, modified and middle clicks. */
export default function CollectionLink({
  id,
  name,
  onOpenCollection,
  underline = 'hover',
}: {
  id: number
  name: string
  onOpenCollection?: (id: number) => void
  underline?: 'always' | 'hover'
}) {
  return (
    <Link
      href={`${window.location.pathname}?collection=${id}`}
      underline={underline}
      onClick={(e) => {
        if (!onOpenCollection || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
          return
        e.preventDefault()
        onOpenCollection(id)
      }}
    >
      {name}
    </Link>
  )
}
