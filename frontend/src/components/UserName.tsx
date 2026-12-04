import { Fragment } from 'react'
import Box from '@mui/material/Box'
import Tooltip from '@mui/material/Tooltip'
import type { SxProps, Theme } from '@mui/material/styles'
import StudentCollectionBadge from './StudentCollectionBadge'
import type { CollectionOwner, Role } from '../types'

export const STUDENT_NAME_BADGE_LABEL = 'Student'

/**
 * A person's display name prefixed with the marbling disc when the person
 * is a student — the app-wide "this name belongs to a student" cue, so a
 * student owner/author/uploader reads the same everywhere a name appears.
 * Renders inline (flex span) so it drops into Typography, table cells,
 * chips and dialog captions without layout changes.
 */
export default function UserName({
  name,
  role,
  badgeSize = 14,
  sx,
}: {
  name: string
  /** Current role — the badge shows only for `student` (undefined on
   *  older owner payloads). */
  role?: Role | string | null
  badgeSize?: number
  sx?: SxProps<Theme>
}) {
  return (
    <Box
      component="span"
      sx={[
        { display: 'inline-flex', alignItems: 'center', gap: 0.5 },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {role === 'student' && (
        <Tooltip title={STUDENT_NAME_BADGE_LABEL}>
          {/* The labeled span is the Tooltip's clone target — the disc
              inside is decorative so 'Student' isn't announced twice. */}
          <Box
            component="span"
            role="img"
            aria-label={STUDENT_NAME_BADGE_LABEL}
            sx={{ display: 'inline-flex', flexShrink: 0, lineHeight: 0 }}
          >
            <StudentCollectionBadge size={badgeSize} decorative />
          </Box>
        </Tooltip>
      )}
      {name}
    </Box>
  )
}

/**
 * Comma-joined collection owners with the student badge prefixing each
 * student owner's name — the rendered counterpart of
 * `describeCollectionOwners`. Program owners render `name (program)`.
 */
export function OwnerNames({ owners }: { owners: CollectionOwner[] }) {
  return owners.map((owner, index) => (
    <Fragment key={owner.kind === 'user' ? `u${owner.userId}` : `p${owner.programId}`}>
      {index > 0 ? ', ' : ''}
      {owner.kind === 'user' ? (
        <UserName name={owner.name} role={owner.role} />
      ) : (
        `${owner.name} (program)`
      )}
    </Fragment>
  ))
}
