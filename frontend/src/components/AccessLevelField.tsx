import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import FormControlLabel from '@mui/material/FormControlLabel'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Typography from '@mui/material/Typography'
import GroupsIcon from '@mui/icons-material/Groups'
import LockIcon from '@mui/icons-material/Lock'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import type { ReactNode } from 'react'
import { ACCESS_LEVEL_LABELS, deriveAccessLevel, type AccessLevel } from '../accessLevel'
import { getInheritedRestrictionSx } from '../restrictionStyles'
import type { CollectionVisibility, Group, Program, Role } from '../types'

/** Item the field edits — categories never offer Private (#1975 §2). */
export type AccessLevelItem = 'collection' | 'board' | 'category'

const ITEM_NOUNS: Record<AccessLevelItem, string> = {
  collection: 'collection',
  board: 'Board',
  category: 'category',
}

// Same glyphs as AccessCue (lock / eye-off / groups); Public stays icon-less —
// "no cue" is the unrestricted signal. currentColor inherits the disabled grey.
const LEVEL_ICONS: Partial<Record<AccessLevel, ReactNode>> = {
  private: <LockIcon sx={{ fontSize: 16 }} />,
  hidden: <VisibilityOffIcon sx={{ fontSize: 16 }} />,
  restricted: <GroupsIcon sx={{ fontSize: 16 }} />,
}

export interface AccessLevelFieldProps {
  item: AccessLevelItem
  /**
   * The stored audience (`visibility` on collections and Boards; the
   * picks-presence on categories — 'restricted' when the item carries
   * programs or groups). Hidden keeps it: under `hidden` a 'restricted'
   * audience greys its program and group picks instead of clearing them,
   * and a show restores it unchanged.
   */
  audience: CollectionVisibility
  /** Curatorial flag — `deriveAccessLevel` folds it into the radio value. */
  hidden: boolean
  onLevelChange: (level: AccessLevel) => void
  /** Viewer's role — curators (admin/instructor) get Restricted and Hidden. */
  role?: Role | null
  /** Viewer's user id — drives the instructor managed-group chip rule. */
  userId?: number
  /**
   * `features.accessLevels` — a curator is not offered Private on a
   * collection until the flag is on (#1981). Boards and categories ignore it.
   */
  accessLevelsEnabled?: boolean
  /**
   * Scope authority (`can_change_scope` on edit, always true on create).
   * Without it every audience option is disabled — only Hidden stays
   * clickable when the caller also has hide authority, because showing or
   * hiding rides `hidden` alone (the curatorial carve-out, #1981).
   */
  canChangeScope?: boolean
  /**
   * Hide authority (`can_hide` on edit; defaults to the curator roles —
   * categories and create forms). Without it the Hidden option only renders
   * (disabled) when it is the item's current level.
   */
  canHide?: boolean
  /** Explains why the Hidden option is disabled even for a hider — e.g. a
   *  collection filed under a hidden category is already hidden by ancestry. */
  hiddenDisabledReason?: string | null
  /** "only owners" wording when the item has co-owners. */
  hasCoOwners?: boolean
  /** A filed collection cannot be Private — the option stays visible but
   *  disabled with the reason (epic #1975 §5). */
  filed?: boolean
  /** Whole control inert while the dialog is busy. */
  disabled?: boolean

  // ── Restricted scope picks ──────────────────────────────────────────
  programs?: Program[]
  groups?: Group[]
  selectedProgramIds?: ReadonlySet<number>
  selectedGroupIds?: ReadonlySet<number>
  onProgramToggle?: (id: number) => void
  onGroupToggle?: (id: number) => void
  /** Programs an instructor may attach; `null` = unrestricted (admin). */
  attachableProgramIds?: number[] | null
  /** Programs/groups already attached — removable even when the caller may
   *  not attach them (the "existing selections can still be removed" rule). */
  currentProgramIds?: number[]
  currentGroupIds?: number[]
  /** Category narrowing: non-inherited chips are disabled, inherited-only
   *  ones render active-dimmed (`categoryUtils.ts` semantics, unchanged). */
  inheritedProgramIds?: number[]
  inheritedGroupIds?: number[]
  /** Item-specific extras rendered after the picks — e.g. the category
   *  incompatible-children warnings. */
  children?: ReactNode
}

interface LevelOption {
  level: AccessLevel
  /** False = not offered to this caller at all (not rendered unless it is
   *  the item's current level — that one always shows, disabled). */
  offered: boolean
  disabled: boolean
  /** Caption under a disabled option explaining why. */
  reason: string | null
}

/**
 * The unified "Visible to" control (#1975 §10, #1982): one radio group lists
 * the access levels the caller may choose for a collection, Board or
 * category — Private / Hidden / Restricted / Public — and Restricted reveals
 * the program and group chips with the role's attach rules.
 *
 * Mapping the choice to stored fields (epic §11) lives in the callers:
 * `onLevelChange` reports the picked level and each dialog writes its own
 * `visibility`/`hidden`/`status` fields.
 */
export default function AccessLevelField({
  item,
  audience,
  hidden,
  onLevelChange,
  role = null,
  userId,
  accessLevelsEnabled = true,
  canChangeScope = true,
  canHide,
  hiddenDisabledReason = null,
  hasCoOwners = false,
  filed = false,
  disabled = false,
  programs = [],
  groups = [],
  selectedProgramIds = new Set<number>(),
  selectedGroupIds = new Set<number>(),
  onProgramToggle,
  onGroupToggle,
  attachableProgramIds = null,
  currentProgramIds = [],
  currentGroupIds = [],
  inheritedProgramIds = [],
  inheritedGroupIds = [],
  children,
}: AccessLevelFieldProps) {
  const noun = ITEM_NOUNS[item]
  const isCurator = role === 'admin' || role === 'instructor'
  const hideAuthority = canHide ?? isCurator
  const level = deriveAccessLevel({ visibility: audience, hidden })
  // Picking the stored audience of a hidden item is a pure show — it flips
  // `hidden` alone, so hide authority (not scope authority) is enough.
  const pureShow = (option: CollectionVisibility) => level === 'hidden' && audience === option
  const curatorPrivateDenied = item === 'collection' && isCurator && accessLevelsEnabled !== true

  const options: LevelOption[] = [
    ...(item === 'category'
      ? []
      : [
          {
            level: 'private' as AccessLevel,
            offered: !curatorPrivateDenied,
            disabled: disabled || filed || !canChangeScope,
            reason:
              !disabled && canChangeScope && filed
                ? `This ${noun} is categorized — remove it from the category to make it Private.`
                : null,
          },
        ]),
    {
      level: 'hidden',
      offered: hideAuthority,
      disabled: disabled || !hideAuthority || hiddenDisabledReason != null,
      reason:
        !disabled && hiddenDisabledReason != null
          ? hiddenDisabledReason
          : !disabled && !hideAuthority && level === 'hidden'
            ? `A curator has hidden this ${noun} — only admins and instructors can show it.`
            : null,
    },
    {
      level: 'restricted',
      offered: isCurator,
      disabled: disabled || (pureShow('restricted') ? !hideAuthority : !canChangeScope),
      reason: null,
    },
    {
      level: 'public',
      offered: true,
      disabled: disabled || (pureShow('public') ? !hideAuthority : !canChangeScope),
      reason: null,
    },
  ]
  const levelDescriptions: Record<AccessLevel, string> = {
    private: hasCoOwners ? 'only owners' : 'only you',
    hidden: 'staff/instructors only, not students',
    restricted: 'specific programs and groups',
    public: 'everyone',
  }

  const picksVisible =
    (level === 'restricted' && isCurator) || (level === 'hidden' && audience === 'restricted')
  const picksGreyed = level === 'hidden'
  const pickDisabled = disabled || !canChangeScope || picksGreyed
  const isProgramDisabled = (programId: number) =>
    pickDisabled ||
    (inheritedProgramIds.length > 0 && !inheritedProgramIds.includes(programId)) ||
    (attachableProgramIds != null &&
      !attachableProgramIds.includes(programId) &&
      !currentProgramIds.includes(programId) &&
      !inheritedProgramIds.includes(programId))
  const isGroupDisabled = (group: Group) =>
    pickDisabled ||
    (inheritedGroupIds.length > 0 && !inheritedGroupIds.includes(group.id)) ||
    (item !== 'category' &&
      role === 'instructor' &&
      !group.instructorIds.includes(userId ?? -1) &&
      !currentGroupIds.includes(group.id))
  // The membership captions only appear when a chip is disabled *because of*
  // membership — not the ancestor narrowing rule (category pickers) or an
  // already-attached removable row.
  const membershipRestrictedProgram =
    inheritedProgramIds.length === 0 &&
    attachableProgramIds != null &&
    programs.some((p) => !attachableProgramIds.includes(p.id) && !currentProgramIds.includes(p.id))
  const managementRestrictedGroup =
    item !== 'category' &&
    role === 'instructor' &&
    groups.some((g) => !g.instructorIds.includes(userId ?? -1) && !currentGroupIds.includes(g.id))
  // Inherited-only categories already carry scope through their ancestry —
  // "missing" only means no own picks AND no inherited ones.
  const scopeMissing =
    level === 'restricted' &&
    selectedProgramIds.size === 0 &&
    selectedGroupIds.size === 0 &&
    inheritedProgramIds.length === 0 &&
    inheritedGroupIds.length === 0

  return (
    <Box>
      <Typography variant="subtitle2" component="p" gutterBottom>
        Visible to
      </Typography>
      <RadioGroup
        aria-label="Visibility"
        value={level}
        onChange={(e) => onLevelChange(e.target.value as AccessLevel)}
      >
        {options
          .filter((option) => option.offered || option.level === level)
          .map((option) => (
            <FormControlLabel
              key={option.level}
              value={option.level}
              control={<Radio size="small" />}
              disabled={option.disabled}
              label={
                // Fixed-width icon column keeps every option's text aligned
                // whether or not its level carries a glyph.
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.75 }}>
                  <Box
                    component="span"
                    aria-hidden
                    sx={{
                      display: 'inline-flex',
                      justifyContent: 'center',
                      width: 18,
                      flexShrink: 0,
                      mt: '2px',
                    }}
                  >
                    {LEVEL_ICONS[option.level]}
                  </Box>
                  <Box>
                    <Typography variant="body2">
                      <strong>{ACCESS_LEVEL_LABELS[option.level]}</strong> —{' '}
                      {levelDescriptions[option.level]}
                    </Typography>
                    {option.reason && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {option.reason}
                      </Typography>
                    )}
                  </Box>
                </Box>
              }
              // Centered, not flex-start: the radio sits mid-label for the
              // common one-line option and mid-block when a disabled reason
              // adds a second line.
              sx={{ alignItems: 'center', mb: 0.5 }}
            />
          ))}
      </RadioGroup>
      {!canChangeScope && (
        <Typography variant="caption" color="text.secondary" display="block">
          Only an owner can change who this {noun} is visible to.
        </Typography>
      )}

      {picksVisible && (
        <Box
          sx={{
            // Kept-but-inactive picks must stay legible: MUI's disabled chip
            // fades the whole chip via opacity (~1.6 : 1) and an opacity
            // wrapper reads 1.42 : 1 — both fail axe. Restore full opacity so
            // each chip keeps its own (passing) label/background pair, and
            // mute via desaturation instead, which preserves luminance.
            '& .MuiChip-root.Mui-disabled': { opacity: 1, filter: 'grayscale(0.85)' },
            ...(picksGreyed ? { filter: 'grayscale(1)' } : null),
          }}
        >
          {programs.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" component="p" gutterBottom>
                Programs
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {programs.map((p) => {
                  const isInheritedOnly =
                    inheritedProgramIds.includes(p.id) && !selectedProgramIds.has(p.id)
                  const active = selectedProgramIds.has(p.id) || isInheritedOnly
                  const chipDisabled = isProgramDisabled(p.id)
                  return (
                    <Chip
                      key={p.id}
                      data-testid="program-chip"
                      label={p.name}
                      size="small"
                      color={active ? 'primary' : 'default'}
                      // Under `picksGreyed` the disabled-axe rule flattens the
                      // inherited-opacity cue — outline inherited chips there
                      // so kept-vs-picked stays readable (#1982 review).
                      variant={active && !(picksGreyed && isInheritedOnly) ? 'filled' : 'outlined'}
                      onClick={
                        chipDisabled || !onProgramToggle ? undefined : () => onProgramToggle(p.id)
                      }
                      disabled={chipDisabled}
                      sx={getInheritedRestrictionSx(isInheritedOnly)}
                    />
                  )
                })}
              </Box>
              {membershipRestrictedProgram && !picksGreyed && (
                <Typography variant="caption" color="text.secondary">
                  You can only restrict to programs you belong to.
                </Typography>
              )}
            </Box>
          )}
          {groups.length > 0 && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" component="p" gutterBottom>
                Groups
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {groups.map((g) => {
                  const isInheritedOnly =
                    inheritedGroupIds.includes(g.id) && !selectedGroupIds.has(g.id)
                  const active = selectedGroupIds.has(g.id) || isInheritedOnly
                  const chipDisabled = isGroupDisabled(g)
                  return (
                    <Chip
                      key={g.id}
                      data-testid="group-chip"
                      label={g.name}
                      size="small"
                      color={active ? 'secondary' : undefined}
                      // Under `picksGreyed` the disabled-axe rule flattens the
                      // inherited-opacity cue — outline inherited chips there
                      // so kept-vs-picked stays readable (#1982 review).
                      variant={active && !(picksGreyed && isInheritedOnly) ? 'filled' : 'outlined'}
                      onClick={
                        chipDisabled || !onGroupToggle ? undefined : () => onGroupToggle(g.id)
                      }
                      disabled={chipDisabled}
                      sx={getInheritedRestrictionSx(isInheritedOnly)}
                    />
                  )
                })}
              </Box>
              {managementRestrictedGroup && !picksGreyed && (
                <Typography variant="caption" color="text.secondary">
                  You can only restrict to groups you manage.
                </Typography>
              )}
            </Box>
          )}
          {scopeMissing && (
            <Alert severity="info" sx={{ mt: 2 }}>
              Select at least one program or group, or choose Public instead.
            </Alert>
          )}
          {!scopeMissing &&
            selectedProgramIds.size > 0 &&
            selectedGroupIds.size > 0 &&
            (item === 'category' ? (
              <Alert severity="info" sx={{ mt: 2 }}>
                This category is restricted by both program and group. A student must be in a listed
                program <strong>and</strong> a listed group to see it.
              </Alert>
            ) : (
              <Alert severity="info" sx={{ mt: 2 }}>
                A student must be in a listed program <strong>and</strong> a listed group to see
                this {noun}.
              </Alert>
            ))}
        </Box>
      )}
      {children}
    </Box>
  )
}
