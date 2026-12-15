import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import FormControlLabel from '@mui/material/FormControlLabel'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Typography from '@mui/material/Typography'
import LockIcon from '@mui/icons-material/Lock'
import CollectionsIcon from '@mui/icons-material/Collections'
import type { ReactNode } from 'react'
import { Fragment } from 'react'
import { ACCESS_LEVEL_LABELS } from '../accessLevel'
import { getInheritedRestrictionSx } from '../restrictionStyles'
import type { CollectionVisibility, Group, Program, Role } from '../types'

/** Item the field edits — categories never offer Private (#1975 §2). */
export type AccessLevelItem = 'collection' | 'board' | 'category'

const ITEM_NOUNS: Record<AccessLevelItem, string> = {
  collection: 'collection',
  board: 'Board',
  category: 'category',
}

// The lock borrows the AccessCue glyph for the one hard-restriction audience;
// Restricted and Public stay icon-less — "no cue" is the unrestricted
// signal, and a lone groups glyph reads ambiguously beside scope text.
// Hidden is not an audience — it rides the dialog header's Hide/Show button
// (#2028) — so it gets no glyph here. currentColor inherits the disabled grey.
const LEVEL_ICONS: Partial<Record<CollectionVisibility, ReactNode>> = {
  private: <LockIcon sx={{ fontSize: 16 }} />,
}

export interface AccessLevelFieldProps {
  item: AccessLevelItem
  /**
   * The stored audience (`visibility` on collections and Boards; the
   * picks-presence on categories — 'restricted' when the item carries
   * programs or groups). Hidden keeps it: the flag is kept alongside the
   * audience and a show restores it unchanged.
   */
  audience: CollectionVisibility
  /**
   * Curatorial flag. It does not join the radio — hidden rides the dialog's
   * header Hide/Show button (#2028) — but it drives the mutual exclusion:
   * while `hidden` is set the Private option greys, since a private item can
   * never be hidden.
   */
  hidden: boolean
  onAudienceChange: (audience: CollectionVisibility) => void
  /** Viewer's role — curators (admin/instructor) get Restricted. */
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
   * Without it every audience option is disabled — showing or hiding rides
   * `hidden` alone via the header button, not this control (#1981, #2028).
   */
  canChangeScope?: boolean
  /** "only owners" wording when the item has co-owners. */
  hasCoOwners?: boolean
  /** A filed collection cannot be Private — the option stays visible but
   *  disabled with the reason (epic #1975 §5). */
  filed?: boolean
  /**
   * Collection-homes unfiling verb (#2102 operator refinement): on the
   * collection editor, picking Private on a filed collection IS the unfile
   * — the option stays enabled, drops its "only you"/"only owners"
   * descriptor, and reveals the consequence info box on selection instead
   * of the legacy disabled reason. The staged save unfiles before PATCHing
   * private
   * (#1982 chain). Pass only when the baseline record is filed; it outranks
   * `filed` but never `holdsImages` (a holder can never be Private).
   */
  unfileOnPrivate?: boolean
  /** A collection that holds images can never be Private (epic #2091
   *  decision 11) — the option stays visible but disabled with the reason.
   *  Takes precedence over `filed`: unfiling alone doesn't lift it. */
  holdsImages?: boolean
  /**
   * Conflict-as-note mode (#2150 follow-up): audiences that clash with the
   * item's current state — filed without the unfile verb, holder, hidden —
   * stay SELECTABLE; picking one reveals an info note under the option
   * explaining why the combination can't be saved, and the caller greys its
   * submit button on the same conditions. Off = the legacy pattern where
   * conflicting options disable with the reason as their caption.
   */
  conflictNotes?: boolean
  /** Caller-supplied Private conflicts the field can't see (e.g. a
   *  program-owned-only collection can never be Private) — rendered with
   *  the computed notes under the selected option. */
  extraPrivateNotes?: string[]
  /** Content nested under the selected option, indented to the option
   *  text — the collection editor passes its Category picker here so the
   *  filing control reads as part of the audience choice it applies to.
   *  The caller supplies it only while an audience that can be filed
   *  (non-Private) is selected. */
  selectionChildren?: ReactNode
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

interface AudienceOption {
  audience: CollectionVisibility
  /** False = not offered to this caller at all (not rendered unless it is
   *  the item's current audience — that one always shows, disabled). */
  offered: boolean
  disabled: boolean
  /** Caption under a disabled option explaining why. */
  reason: string | null
}

/**
 * The "Visible to" audience control (#1975 §10, #1982, reworked #2028): the
 * radio group lists the audiences the caller may choose for a collection,
 * Board or category — Private / Public / Restricted — and Restricted reveals
 * the program and group chips with the role's attach rules. Hidden is not an
 * audience: it rides each dialog's header Hide/Show button and only enters
 * here as the mutual exclusion that greys Private while the item is hidden.
 *
 * Mapping the choice to stored fields lives in the callers:
 * `onAudienceChange` reports the picked audience and each dialog writes its
 * own `visibility`/`status` field.
 */
export default function AccessLevelField({
  item,
  audience,
  hidden,
  onAudienceChange,
  role = null,
  userId,
  accessLevelsEnabled = true,
  canChangeScope = true,
  hasCoOwners = false,
  filed = false,
  unfileOnPrivate = false,
  holdsImages = false,
  conflictNotes = false,
  extraPrivateNotes = [],
  selectionChildren,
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
  const curatorPrivateDenied = item === 'collection' && isCurator && accessLevelsEnabled !== true

  const options: AudienceOption[] = [
    ...(item === 'category'
      ? []
      : [
          {
            audience: 'private' as CollectionVisibility,
            offered: !curatorPrivateDenied,
            // `hidden` greys Private — the other half of the mutual
            // exclusion that keeps private × hidden unreachable (#2028).
            // `unfileOnPrivate` lifts the filed lockout: the pick itself is
            // the staged unfile (#2102 follow-up). Under `conflictNotes`
            // the state conflicts don't disable at all — they surface as
            // info notes on selection and the caller's Save gate blocks.
            disabled:
              disabled ||
              !canChangeScope ||
              (!conflictNotes && ((filed && !unfileOnPrivate) || holdsImages || hidden)),
            reason: conflictNotes
              ? null
              : !disabled && canChangeScope && holdsImages
                ? `This ${noun} holds images — move its images out first to make it Private.`
                : !disabled && canChangeScope && !unfileOnPrivate && filed
                  ? `This ${noun} is categorized — remove it from the category to make it Private.`
                  : null,
          },
        ]),
    {
      audience: 'public',
      offered: true,
      disabled: disabled || !canChangeScope,
      reason: null,
    },
    // Restricted comes last so the program/group chips it reveals sit
    // directly beneath their option instead of burying Public between them.
    {
      audience: 'restricted',
      offered: isCurator,
      disabled: disabled || !canChangeScope,
      reason: null,
    },
  ]
  const audienceDescriptions: Record<CollectionVisibility, string> = {
    private: hasCoOwners ? 'only owners' : 'only you',
    restricted: 'specific programs and groups',
    public: 'everyone',
  }

  // The picks stay editable while hidden — the flag only suppresses the item
  // from students, and preparing a restricted audience while hidden is a
  // real workflow (#2028).
  const picksVisible = audience === 'restricted' && isCurator
  const pickDisabled = disabled || !canChangeScope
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
    audience === 'restricted' &&
    selectedProgramIds.size === 0 &&
    selectedGroupIds.size === 0 &&
    inheritedProgramIds.length === 0 &&
    inheritedGroupIds.length === 0

  // Selected-but-unsaveable Private (#2150 follow-up): under `conflictNotes`
  // the same causes that captioned the disabled option now surface as info
  // notes under the selected option, and the caller's submit gate blocks on
  // them. `filed` stays keyed on the caller's current filing — where the
  // pick itself is the unfile verb it clears, and `unfileOnPrivate` takes
  // the consequence note instead.
  const privateConflictNotes: string[] =
    conflictNotes && audience === 'private'
      ? [
          ...(hidden ? [`A Private ${noun} can't be hidden.`] : []),
          ...(holdsImages
            ? [`This ${noun} holds images — move its images out first to make it Private.`]
            : []),
          ...(filed && !unfileOnPrivate
            ? [`This ${noun} is categorized — remove it from the category to make it Private.`]
            : []),
          ...extraPrivateNotes,
        ]
      : []

  return (
    <Box>
      <Typography variant="subtitle2" component="p" gutterBottom>
        Visible to
      </Typography>
      <RadioGroup
        aria-label="Visibility"
        value={audience}
        onChange={(e) => onAudienceChange(e.target.value as CollectionVisibility)}
      >
        {options
          .filter((option) => option.offered || option.audience === audience)
          .map((option) => (
            <Fragment key={option.audience}>
              <FormControlLabel
                value={option.audience}
                control={<Radio size="small" />}
                disabled={option.disabled}
                label={
                  <Box>
                    {/* A clearly distinguishable grey marks the inactive
                      option — MUI's disabled radio alone reads too close to
                      active (#2028 review). */}
                    <Typography
                      variant="body2"
                      color={option.disabled ? 'text.disabled' : undefined}
                    >
                      <strong>{ACCESS_LEVEL_LABELS[option.audience]}</strong>
                      {LEVEL_ICONS[option.audience] && (
                        <Box component="span" aria-hidden>
                          {' ('}
                          <Box
                            component="span"
                            sx={{
                              display: 'inline-flex',
                              mx: 0.25,
                              verticalAlign: '-2px',
                            }}
                          >
                            {LEVEL_ICONS[option.audience]}
                          </Box>
                          )
                        </Box>
                      )}
                      {/* The unfile verb drops the audience descriptor — the
                        consequence caption below says what the pick does
                        instead (#2102 follow-up). */}
                      {option.audience === 'private' && unfileOnPrivate
                        ? null
                        : ` — ${audienceDescriptions[option.audience]}`}
                    </Typography>
                    {option.reason && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {option.reason}
                      </Typography>
                    )}
                    {option.audience === 'private' &&
                      audience === 'private' &&
                      (privateConflictNotes.length > 0 || unfileOnPrivate) && (
                        <Box sx={{ mt: 0.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                          {privateConflictNotes.map((note) => (
                            <Alert key={note} severity="info">
                              {note}
                            </Alert>
                          ))}
                          {/* Picking Private on a filed collection IS the
                            unfile (#2102) — the consequence surfaces as an
                            info box on selection, the same way Restricted
                            reveals its scope picks. */}
                          {unfileOnPrivate && (
                            <Alert severity="info">
                              Collection will move from this category to your Personal Collections{' '}
                              <CollectionsIcon
                                fontSize="inherit"
                                sx={{ verticalAlign: '-0.125em', mr: 0.25 }}
                                aria-hidden
                              />
                              page.
                            </Alert>
                          )}
                        </Box>
                      )}
                  </Box>
                }
                // Centered, not flex-start: the radio sits mid-label for the
                // common one-line option and mid-block when a disabled reason
                // adds a second line.
                sx={{ alignItems: 'center', mb: 0.5 }}
              />
              {/* Nested under the selected option, aligned with its label
                text — the collection editor's Category picker reads as part
                of the audience choice it applies to. */}
              {option.audience === audience && selectionChildren != null && (
                <Box sx={{ pl: '30px', pb: 1 }}>{selectionChildren}</Box>
              )}
            </Fragment>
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
            // Disabled picks must stay legible: MUI's disabled chip fades the
            // whole chip via opacity (~1.6 : 1) and an opacity wrapper reads
            // 1.42 : 1 — both fail axe. Restore full opacity so each chip
            // keeps its own (passing) label/background pair, and mute via
            // desaturation instead, which preserves luminance.
            '& .MuiChip-root.Mui-disabled': { opacity: 1, filter: 'grayscale(0.85)' },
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
                      variant={active ? 'filled' : 'outlined'}
                      onClick={
                        chipDisabled || !onProgramToggle ? undefined : () => onProgramToggle(p.id)
                      }
                      disabled={chipDisabled}
                      sx={getInheritedRestrictionSx(isInheritedOnly)}
                    />
                  )
                })}
              </Box>
              {membershipRestrictedProgram && (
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
                      variant={active ? 'filled' : 'outlined'}
                      onClick={
                        chipDisabled || !onGroupToggle ? undefined : () => onGroupToggle(g.id)
                      }
                      disabled={chipDisabled}
                      sx={getInheritedRestrictionSx(isInheritedOnly)}
                    />
                  )
                })}
              </Box>
              {managementRestrictedGroup && (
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
