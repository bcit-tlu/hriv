import type { Category, CollectionVisibility, Group, Program, User } from './types'

/**
 * Unified access levels (#1975, #1979): every shareable item (categories,
 * collections, Boards) is presented through the same four-level ladder.
 * The two stored fields stay `visibility` (the audience:
 * `private | restricted | public`) and `hidden` (curatorial flag); the level
 * is derived — never stored client-side.
 */
export type AccessLevel = 'private' | 'hidden' | 'restricted' | 'public'

/**
 * Display labels for the four levels. They replace
 * `COLLECTION_VISIBILITY_LABELS` for presentation: the ladder adds `hidden`
 * and the cue drops the Public chip entirely ("no chip means no restriction
 * of its own", epic §9).
 */
export const ACCESS_LEVEL_LABELS: Record<AccessLevel, string> = {
  private: 'Private',
  hidden: 'Hidden',
  restricted: 'Restricted',
  public: 'Public',
}

export interface AccessLevelInput {
  /** Stored audience (`visibility` on collections and Boards). */
  visibility: CollectionVisibility
  /**
   * Curatorial hide flag. Optional: Boards have no `hidden` column yet, so
   * their level derives from `visibility` alone until the backend adds it.
   */
  hidden?: boolean | null
  /**
   * Server-derived level (`access_level` on API responses, epic §11). When
   * present it wins verbatim — the derivation below only runs as a fallback
   * for payloads that do not carry it yet.
   */
  accessLevel?: AccessLevel | null
}

/**
 * Derives the access level (epic §11): `private` when `visibility` is
 * `private` (a private row is never hidden), otherwise `hidden` when the
 * flag is set, otherwise the stored `visibility` value (`restricted` or
 * `public`).
 */
export function deriveAccessLevel({
  visibility,
  hidden,
  accessLevel,
}: AccessLevelInput): AccessLevel {
  if (accessLevel != null) return accessLevel
  if (visibility === 'private') return 'private'
  if (hidden) return 'hidden'
  return visibility
}

/**
 * Student cue rule (epic §9, issue #1979): a student sees access cues only
 * on items they own — the lock on their own Private item, the Hidden cue on
 * an item of theirs a curator hid. Every other role sees cues on every item
 * the API returned. `owned` means a user owner-row; program ownership never
 * grants ownership to a student (epic §1).
 *
 * A `null`/unknown viewer is treated as non-student: these surfaces are
 * role-gated upstream and the cue carries no privileged information.
 */
export function canSeeAccessCue(
  viewer: Pick<User, 'role'> | null | undefined,
  owned: boolean,
): boolean {
  return viewer?.role !== 'student' || owned
}

/**
 * Everything `accessCueRenders` needs beyond the level inputs — kept
 * component-free so `AccessCue.tsx` exports only the component (the
 * `react-refresh/only-export-components` ESLint rule requires it).
 */
export interface AccessCueGateInput extends AccessLevelInput {
  /** Signed-in viewer — drives the student cue rule (`canSeeAccessCue`). */
  viewer?: Pick<User, 'role'> | null
  /**
   * True when the viewer holds a user owner-row on the item. Students see
   * cues only on items they own; other roles are unaffected.
   */
  owned?: boolean
  /**
   * Program/group chips render the restriction beside the cue (#1567 rule):
   * a Restricted item with scope chips shows no cue of its own — the chips
   * already name who it is limited to. An unscoped Restricted item keeps
   * the fallback cue so its level still reads.
   */
  hasScopeChips?: boolean
}

/**
 * Whether `AccessCue` mounts a node for these inputs. Callers rendering the
 * cue inside a flex row must gate the row itself on this predicate — an
 * empty wrapper still counts as a flex item and adds a phantom gap (#1567).
 * Keep it in sync with the component's own early returns.
 */
export function accessCueRenders({
  viewer,
  owned = false,
  hasScopeChips = false,
  ...input
}: AccessCueGateInput): boolean {
  if (!canSeeAccessCue(viewer, owned)) return false
  const level = deriveAccessLevel(input)
  if (level === 'public') return false
  if (level === 'restricted' && hasScopeChips) return false
  return true
}

export interface RestoredAudienceInput {
  /** Stored audience the show restores (`visibility`). */
  visibility: CollectionVisibility
  /** Restricted scope on the item — empty unless `visibility === 'restricted'`. */
  programIds: number[]
  groupIds: number[]
  programs: readonly Program[]
  groups: readonly Group[]
  categoryPath: readonly Category[] | null
  item: 'collection' | 'board'
}

export interface AudienceRequirement {
  source: string
  kind: 'Program' | 'Group'
  names: string[]
}

// Each category and the item impose independent requirements. Intersecting
// their IDs would miss students who satisfy them via different memberships.
export function restoredAudience({
  item,
  categoryPath,
  visibility,
  programIds,
  groupIds,
  programs,
  groups,
}: RestoredAudienceInput): { message: string; requirements: AudienceRequirement[] } {
  const requirements: AudienceRequirement[] = []
  const hidden = categoryPath?.find((c) => c.status === 'hidden')
  if (hidden) {
    return {
      message: `Students still cannot see this collection while the category "${hidden.label}" is hidden.`,
      requirements,
    }
  }
  if (visibility === 'private') return { message: 'Only owners can see this.', requirements }
  const addScope = (source: string, pids: number[], gids: number[]) => {
    if (pids.length)
      requirements.push({
        source,
        kind: 'Program',
        names: pids.map((id) => programs.find((p) => p.id === id)?.name ?? `Program ${id}`),
      })
    if (gids.length)
      requirements.push({
        source,
        kind: 'Group',
        names: gids.map((id) => groups.find((g) => g.id === id)?.name ?? `Group ${id}`),
      })
  }
  for (const category of categoryPath ?? [])
    addScope(category.label, category.programIds, category.groupIds)
  if (visibility === 'restricted') {
    if (!programIds.length && !groupIds.length) {
      return {
        message:
          'No programs or groups are selected. Showing this will not grant access to other students.',
        requirements: [],
      }
    }
    addScope(item === 'board' ? 'Board' : 'Collection', programIds, groupIds)
  }
  if (!categoryPath) {
    return {
      message:
        'Category restrictions still apply. The full student audience could not be determined.',
      requirements,
    }
  }
  const message =
    requirements.length === 0
      ? 'Students in all programs will see this.'
      : requirements.length === 1
        ? 'Students must meet this requirement to see it:'
        : 'Students must meet all of these requirements to see it:'
  return { message, requirements }
}
