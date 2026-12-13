import { useEffect, useMemo, useState } from 'react'
import Autocomplete from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { fetchUsersPaged, type ApiUser, type ReassignRequiredCollection } from '../api'

/** State one dialog keeps while it is blocked on a reassign_required 409. */
export interface OwnershipTransferBlock {
  collections: ReassignRequiredCollection[]
  target: ApiUser | null
}

/**
 * Epic #2091 decision 21: when a delete / demotion / deactivation 409s with
 * `reassign_required`, the dialog shows this picker — the affected
 * collections plus a required single-select of the active admin/instructor
 * who takes ownership when the request is retried.
 *
 * The candidate list is fetched once on mount (unpaginated) and filtered
 * client-side: active admins/instructors only, excluding the users the
 * request removes or makes ineligible. The backend re-validates the same
 * rules (422 on an ineligible target).
 */
interface OwnershipTransferPickerProps {
  /** Collections the 409 detail listed — rendered so the operator sees what is at stake. */
  collections: ReassignRequiredCollection[]
  /** Users being deleted/demoted/deactivated — never valid targets. */
  excludeUserIds: number[]
  value: ApiUser | null
  onChange: (user: ApiUser | null) => void
  disabled?: boolean
}

export default function OwnershipTransferPicker({
  collections,
  excludeUserIds,
  value,
  onChange,
  disabled = false,
}: OwnershipTransferPickerProps) {
  const [users, setUsers] = useState<ApiUser[] | null>(null)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    let cancelled = false
    // No page params → unpaginated directory list; rare dialog, small orgs.
    fetchUsersPaged({})
      .then(({ items }) => {
        if (!cancelled) setUsers(items)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const options = useMemo(() => {
    const excluded = new Set(excludeUserIds)
    return (users ?? [])
      .filter(
        (u) => u.active && (u.role === 'admin' || u.role === 'instructor') && !excluded.has(u.id),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [users, excludeUserIds])

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Typography variant="body2" color="text.secondary">
        {collections.length === 1
          ? 'This collection holds images and would be left without an eligible owner:'
          : 'These collections hold images and would be left without an eligible owner:'}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
        {collections.map((c) => (
          <Chip key={c.id} size="small" variant="outlined" label={c.name} />
        ))}
      </Box>
      <Typography variant="body2" color="text.secondary">
        Choose an active admin or instructor to take ownership — the transfer happens with this
        change.
      </Typography>
      {users == null && !loadError ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 1 }}>
          <CircularProgress size={20} />
        </Box>
      ) : loadError ? (
        <Typography variant="body2" color="error">
          Failed to load people. Close the dialog and try again.
        </Typography>
      ) : (
        <Autocomplete
          options={options}
          value={value}
          onChange={(_event, next) => onChange(next)}
          getOptionLabel={(u) => u.name}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          disabled={disabled}
          size="small"
          renderOption={(props, option) => {
            const { key, ...rest } = props
            return (
              <li key={key} {...rest}>
                <Box>
                  <Typography variant="body2">{option.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {option.email} — {option.role}
                  </Typography>
                </Box>
              </li>
            )
          }}
          renderInput={(params) => <TextField {...params} label="Transfer ownership to" required />}
          noOptionsText="No active admins or instructors available"
        />
      )}
    </Box>
  )
}
