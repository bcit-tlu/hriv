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
    <Box component="span" sx={sx}>
      {role === 'student' && (
        <Tooltip title={STUDENT_NAME_BADGE_LABEL}>
          {/* The labeled span is the Tooltip's clone target — the disc
              inside is decorative so 'Student' isn't announced twice. An
              inline-flex wrapper would baseline to its bottom edge and
              lift the name off the surrounding text's baseline — the
              -0.125em shift centers the disc on the text like an icon. */}
          <Box
            component="span"
            role="img"
            aria-label={STUDENT_NAME_BADGE_LABEL}
            sx={{ display: 'inline', lineHeight: 0, verticalAlign: '-0.125em' }}
          >
            <StudentCollectionBadge size={badgeSize} decorative />
          </Box>
        </Tooltip>
      )}
      {/* A real text space — a margin would gap visually but the name's
          accessible label would still concatenate with no whitespace. */}
      {role === 'student' ? ' ' : ''}
      {name}
    </Box>
  )
}

/**
 * Comma-joined collection owners with the student badge prefixing each
 * student owner's name — the rendered counterpart of
 * `describeCollectionOwners`. Program owners render `name (program)`;
 * orphaned lists render 'No owner' like that helper does.
 */
export function OwnerNames({ owners }: { owners: CollectionOwner[] }) {
  if (owners.length === 0) return 'No owner'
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
