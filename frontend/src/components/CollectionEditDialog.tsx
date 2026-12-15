import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import Collections from '@mui/icons-material/Collections'
import {
  collectionConflictCurrent,
  fetchCollectionDeleteImpact,
  userMessage,
  type CollectionDomain,
  type CollectionDeleteImpact,
} from '../api'
import { AuthContext } from '../authContextValue'
import {
  COLLECTION_TYPE_LABELS,
  STUDENT_MAX_COLLECTIONS_PER_TYPE,
  SYNCHRONIZED_MAX_IMAGES,
  apiCollectionToCollection,
  linkedElsewhereSummary,
} from '../collectionUtils'
import { getAttachableProgramIds } from '../programAttach'
import { findCategoryPath, isCategoryHiddenInTree } from '../treeUtils'
import AccessLevelField from './AccessLevelField'
import CategoryPickerSelect from './CategoryPickerSelect'
import { categoryDestination, destinationToCategoryId } from './categoryOptionUtils'
import VisibilityStateMenu from './VisibilityStateMenu'
import ShowItemConfirmDialog from './ShowItemConfirmDialog'
import { CollectionTypeChip } from './CollectionCard'
import type {
  Category,
  Collection,
  CollectionType,
  CollectionVisibility,
  Group,
  Program,
} from '../types'

const EMPTY_PROGRAMS: Program[] = []
const EMPTY_GROUPS: Group[] = []

export interface CollectionFormValues {
  name: string
  description: string | null
  type: CollectionType
  visibility: CollectionVisibility
  /** Only populated when `visibility === 'restricted'` (the API 422s otherwise). */
  programIds: number[]
  groupIds: number[]
  /**
   * Category filing for edits (#1566): not a PATCH field — the caller turns a
   * change into `POST …/move`. Always carries the collection's current
   * category so an unchanged save is a no-op; `null` = unfiled, not on Browse.
   */
  categoryId: number | null
  /**
   * Curatorial hide (#1566): toggled by the Hide link in the title — the same
   * form-field pattern EditImageModal/EditCategoryDialog use, so it persists
   * on Save rather than immediately.
   */
  hidden: boolean
}

export interface CollectionEditDialogProps {
  /** Omit for legacy behavior. "all" asks curators before opening a new form. */
  context?: CollectionDomain
  open: boolean
  onClose: () => void
  /** Existing collection to edit (type is locked). Omit / null to create a new one. */
  collection?: Collection | null
  /**
   * Initial type for a new collection (#1554) — callers pass the type page /
   * facet the dialog was opened from so a create lands in the list the user
   * is looking at. Ignored when editing.
   */
  defaultType?: CollectionType
  /**
   * Initial category for a new collection — e.g. the Browse scope the
   * "+ New collection" button was clicked from. Ignored when editing (the
   * collection's own `categoryId` wins) and while the create's audience is
   * the Private default (a Private collection is never filed); it applies
   * once the audience is widened.
   */
  defaultCategoryId?: number | null
  /** Collection types at the student's create limit. */
  typesAtLimit?: ReadonlySet<CollectionType>
  /**
   * `accessLevels` deployment flag (#1981): curators may choose Private
   * only while it is on. Threaded from the App-level `useFeatures` — the
   * dialog never refetches it.
   */
  accessLevelsEnabled?: boolean
  /**
   * `collection_homes` deployment flag (epic #2091): the delete confirmation
   * preflights member impact — homed images move to Recently deleted, which
   * the legacy "images are not deleted" caption gets wrong for holders.
   */
  collectionHomesEnabled?: boolean
  programs?: Program[]
  groups?: Group[]
  /**
   * Persist the form. `version` is the optimistic-concurrency token for edits
   * (null on create). `baseline` is the record the form was seeded from (the
   * authoritative copy after a conflict reload) so callers can send only the
   * changed fields. Rejections are shown inside the dialog via `userMessage`;
   * a stale-version 409 additionally offers to reload the current values.
   */
  onSave: (
    values: CollectionFormValues,
    version: number | null,
    baseline: Collection | null,
  ) => Promise<void>
  /**
   * Delete affordance inside the dialog (#1554) — mirrors EditImageModal's
   * click-to-confirm button. Callers close the dialog on success; rejections
   * surface in the dialog's error alert.
   */
  onDelete?: () => Promise<void>
  /**
   * Browse category tree (#1566): renders the CategoryPickerSelect on edits
   * when the caller can file collections, and resolves the "Hidden by
   * Category" state of the title's Hide link.
   */
  categories?: Category[]
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<number | void>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<void>
  onToggleVisibility?: (categoryId: number) => Promise<void>
  onViewCollection?: () => void
}

const TYPE_HELP: Record<CollectionType, string> = {
  synchronized: `Up to ${SYNCHRONIZED_MAX_IMAGES} images viewed side by side with a shared viewport.`,
  sequence: 'An ordered set of images stepped through one at a time.',
}

export default function CollectionEditDialog(props: CollectionEditDialogProps) {
  const role = useContext(AuthContext)?.currentUser?.role
  const [choice, setChoice] = useState<'personal' | 'course' | null>(null)
  if (!props.open && choice != null) setChoice(null)

  // Edit follows the record, including when opened from a cross-domain link.
  // A neutral source supplies the members, never the audience or filing.
  let domain = props.context
  if (domain && props.collection)
    domain = props.collection.categoryId == null ? 'personal' : 'course'
  else if (domain === 'all') {
    if (role !== 'admin' && role !== 'instructor') domain = 'personal'
    else if (choice) domain = choice
    else
      return (
        <Dialog open={props.open} onClose={props.onClose} maxWidth="xs" fullWidth>
          <DialogTitle>New Collection</DialogTitle>
          <DialogContent sx={{ display: 'grid', gap: 2, '& .MuiButton-root': { mx: -1 } }}>
            <Box>
              <Button onClick={() => setChoice('personal')}>New personal collection</Button>
              <Typography variant="body2" color="text.secondary">
                Organize linked images for yourself. Starts&nbsp;Private.
              </Typography>
            </Box>
            <Box>
              <Button onClick={() => setChoice('course')}>New course collection</Button>
              <Typography variant="body2" color="text.secondary">
                Prepare teaching material in a Browse category. Starts&nbsp;Hidden.
              </Typography>
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={props.onClose}>Cancel</Button>
          </DialogActions>
        </Dialog>
      )
  }
  return <CollectionForm {...props} context={domain} />
}

function CollectionForm({
  context,
  open,
  onClose,
  collection = null,
  defaultType = 'sequence',
  defaultCategoryId = null,
  typesAtLimit,
  accessLevelsEnabled,
  collectionHomesEnabled,
  programs = EMPTY_PROGRAMS,
  groups = EMPTY_GROUPS,
  onSave,
  onDelete,
  categories = [],
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  onViewCollection,
}: CollectionEditDialogProps) {
  const isEdit = collection != null
  const personal = context === 'personal'
  const course = context === 'course'
  const auth = useContext(AuthContext)
  const currentUser = auth?.currentUser ?? null
  // Filing into a category is curatorial (admin/instructor), matching the
  // move endpoint's authority — owners of other roles get no picker (#1566).
  const canFile = !personal && (currentUser?.role === 'admin' || currentUser?.role === 'instructor')
  // A curator may choose Private only while the access-levels flag is on
  // (#1981); students/staff always may. `accessLevelsEnabled` is threaded
  // from the App-level features — the dialog never refetches it.
  // Metadata writes are owner-scoped (#1567): a curator opening the dialog
  // only to refile/hide gets the picker and the hide option, not the fields
  // a PATCH would 403 on.
  const canEditMeta = !isEdit || (collection?.permissions.canEdit ?? false)
  // Field-level authz (#1531): editing metadata is owner/editor-level, but
  // changing visibility scope requires `can_change_scope`. On create the
  // creator always sets the initial scope.
  const canChangeScope = !isEdit || (collection?.permissions.canChangeScope ?? false)
  // Hide authority gates the header button's activity, not its presence — a
  // caller who cannot hide/show still sees the state reported, the way the
  // radio used to render the current level disabled (#2028).
  const canHideCollection = isEdit ? (collection?.permissions.canHide ?? false) : canFile
  const attachableProgramIds = getAttachableProgramIds(currentUser)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [type, setType] = useState<CollectionType>('sequence')
  const [visibility, setVisibility] = useState<CollectionVisibility>('private')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [hidden, setHidden] = useState(false)
  const [selectedProgramIds, setSelectedProgramIds] = useState<Set<number>>(new Set())
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<number>>(new Set())
  const [version, setVersion] = useState<number | null>(null)
  const [baseline, setBaseline] = useState<Collection | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<Collection | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmShow, setConfirmShow] = useState(false)
  const [confirmView, setConfirmView] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Delete preflight (#2101): homed/linked impact for the confirm caption.
  const [deleteImpact, setDeleteImpact] = useState<CollectionDeleteImpact | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const seedFrom = (source: Collection | null) => {
    setName(source?.name ?? '')
    setDescription(source?.description ?? '')
    const initialType =
      source?.type ??
      (typesAtLimit?.has(defaultType)
        ? defaultType === 'sequence'
          ? 'synchronized'
          : 'sequence'
        : defaultType)
    setType(initialType)
    // Course drafts start Hidden with a Public audience. A legacy curator
    // without access levels has the same defaults.
    const hiddenDefault = source == null && canFile && (course || accessLevelsEnabled !== true)
    setVisibility(source?.visibility ?? (hiddenDefault ? 'public' : 'private'))
    setCategoryId(source ? source.categoryId : hiddenDefault ? defaultCategoryId : null)
    setHidden(source?.hidden ?? hiddenDefault)
    setSelectedProgramIds(new Set(source?.programIds ?? []))
    setSelectedGroupIds(new Set(source?.groupIds ?? []))
    setVersion(source?.version ?? null)
    setBaseline(source)
    setError(null)
    setConflict(null)
    setSaving(false)
    setConfirmDelete(false)
    setConfirmView(false)
    setDeleting(false)
    setDeleteImpact(null)
  }

  // Populate state from props when dialog opens (false → true transition only),
  // same pattern as EditCategoryDialog.
  const prevOpen = useRef(false)
  useEffect(() => {
    if (open && !prevOpen.current) seedFrom(collection)
    prevOpen.current = open
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seedFrom captures type limits at open time
  }, [open, collection])

  // Render-phase adjustment (same pattern as CollectionGraphDialog): when a
  // new collection's chosen type hits the cap, fall back to the other type.
  if (open && collection == null && typesAtLimit?.has(type)) {
    const otherType = type === 'sequence' ? 'synchronized' : 'sequence'
    if (!typesAtLimit.has(otherType)) setType(otherType)
  }

  // A save that partially succeeded (metadata PATCH ok, chained category move
  // failed) returns a newer record while the dialog stays open (#1567):
  // advance baseline/version to the saved state so a retry diffs against it
  // instead of replaying a stale-version PATCH. Field values are deliberately
  // NOT reseeded — the user's in-progress edits (like the category pick) stay.
  // Render-phase adjustment keyed on the prop change.
  if (
    open &&
    collection &&
    baseline &&
    collection.id === baseline.id &&
    collection.version > baseline.version
  ) {
    setVersion(collection.version)
    setBaseline(collection)
  }

  const handleEntered = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const toggleProgram = (programId: number) => {
    setSelectedProgramIds((prev) => {
      const next = new Set(prev)
      if (next.has(programId)) next.delete(programId)
      else next.add(programId)
      return next
    })
  }

  const toggleGroup = (groupId: number) => {
    setSelectedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  // The audience radio writes `visibility` only — `hidden` rides the header
  // button (#2028), and the Private radio is unreachable while it is set.
  // Picking Private clears the filing rather than 422ing on a filed Private
  // write: on create the pick is cleared on the way in (the create picker
  // offers no 'None' to clear with), and on a filed edit under collection
  // homes the pick IS the unfile verb — staged until Save (#2102 follow-up).
  // Widening again restores the record's own filing on edit, or the Browse
  // scope the dialog was opened from on create (the pre-#1986 default) —
  // never a stale pick.
  const applyAudience = (next: CollectionVisibility) => {
    setVisibility(next)
    if (next === 'private') setCategoryId(null)
    // Restore the Browse scope on create, or the record's own filing when
    // leaving the staged-Private unfile under collection homes. Otherwise a
    // null pick is deliberate (the legacy picker's selectable None) and an
    // audience flip must not undo it (#2126 review).
    else if (
      !personal &&
      categoryId === null &&
      (!isEdit || (collectionHomesEnabled === true && visibility === 'private'))
    ) {
      setCategoryId(isEdit ? (baseline?.categoryId ?? null) : defaultCategoryId)
    }
  }

  // Attach authority mirrors the category dialogs: instructors may only add
  // programs they belong to and groups they manage; anything already attached
  // stays toggleable so any editor can narrow or drop scope.
  const currentProgramIds = baseline?.programIds ?? []
  const currentGroupIds = baseline?.groupIds ?? []

  const restricted = visibility === 'restricted'
  const scopeMissing = restricted && selectedProgramIds.size === 0 && selectedGroupIds.size === 0
  const bothTypesAtLimit = typesAtLimit?.has('sequence') && typesAtLimit.has('synchronized')
  const selectedTypeAtLimit = !isEdit && (typesAtLimit?.has(type) ?? false)
  // The API caps names at 255 (CollectionCreate/Update) — validating here
  // keeps a rejected rename from committing companion saves (unfile/hide)
  // first (#1982).
  // `[...str]` iterates code points like the API's max_length — `str.length`
  // counts UTF-16 units and would reject 255-point names with emoji.
  const nameTooLong = [...name.trim()].length > 255
  const canSubmit =
    (!course || (categoryId != null && visibility !== 'private' && (isEdit || canFile))) &&
    name.trim().length > 0 &&
    !nameTooLong &&
    !scopeMissing &&
    // On create a curator's Private collection stays unfiled (epic #1975
    // §5), so the category requirement is waived for it. On edit the API's
    // machine-readable 422 explains a filed→Private move.
    (isEdit || !canFile || visibility === 'private' || categoryId != null) &&
    !saving &&
    !deleting &&
    (isEdit || (!bothTypesAtLimit && !selectedTypeAtLimit))
  const sameIds = (current: Set<number>, original: number[]) =>
    current.size === original.length && original.every((id) => current.has(id))
  const isDirty =
    isEdit &&
    baseline != null &&
    (name.trim() !== baseline.name ||
      (description.trim() || null) !== baseline.description ||
      visibility !== baseline.visibility ||
      categoryId !== (baseline.categoryId ?? null) ||
      hidden !== baseline.hidden ||
      !sameIds(selectedProgramIds, baseline.programIds) ||
      !sameIds(selectedGroupIds, baseline.groupIds))
  // A collection filed inside a hidden category is hidden by ancestry, so
  // picking Hidden itself is redundant — the option disables with the reason,
  // the EditImageModal "Hidden by category" convention (#1566).
  const categoryHidden = (course || isEdit) && isCategoryHiddenInTree(categories, categoryId)
  const categoryPath =
    course && categoryId != null ? findCategoryPath(categories, categoryId) : null
  const inheritedScope = categoryPath?.some((cat) => cat.programIds.length || cat.groupIds.length)

  const handleViewCollection = () => {
    if (!onViewCollection) return
    if (isDirty) setConfirmView(true)
    else onViewCollection()
  }

  const buildValues = (): CollectionFormValues => ({
    name: name.trim(),
    description: description.trim() ? description.trim() : null,
    type,
    visibility,
    programIds: restricted ? Array.from(selectedProgramIds) : [],
    groupIds: restricted ? Array.from(selectedGroupIds) : [],
    // Private creates are unfiled (epic #1975 §5) — never send a category.
    categoryId: visibility === 'private' && !isEdit ? null : categoryId,
    hidden,
  })

  const submitValues = async (values: CollectionFormValues) => {
    setSaving(true)
    setError(null)
    setConflict(null)
    try {
      await onSave(values, version, baseline)
      onClose()
    } catch (err) {
      const current = collectionConflictCurrent(err)
      if (current) setConflict(apiCollectionToCollection(current))
      setError(
        userMessage(
          err,
          isEdit
            ? 'Failed to update collection.'
            : "Couldn't create the collection. Please try again.",
          { includeServerDetail: !isEdit },
        ),
      )
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async () => {
    if (!canSubmit) return
    const values = buildValues()
    // Unhiding names the audience it restores — the same gate the table's
    // visibility switch applies, now that Show lives only on this form. A
    // Private draft restores no student audience, so it saves directly —
    // confirming would announce "all students" and its Cancel would strand
    // a Private+hidden combination the API rejects.
    if (baseline?.hidden === true && !values.hidden && values.visibility !== 'private') {
      setConfirmShow(true)
      return
    }
    await submitValues(values)
  }

  const handleReloadConflict = () => {
    if (conflict) seedFrom(conflict)
  }

  // Same click-to-confirm delete as EditImageModal: first click arms, second
  // fires; the caller closes the dialog on success. Arming also preflights
  // the member impact (#2101) — a failed fetch degrades to count-free copy.
  const handleDelete = async () => {
    if (!onDelete) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      if (collectionHomesEnabled && collection != null) {
        setDeleteImpact(null)
        void fetchCollectionDeleteImpact(collection.id)
          .then(setDeleteImpact)
          .catch(() => setDeleteImpact(null))
      }
      return
    }
    setDeleting(true)
    try {
      await onDelete()
    } catch (err) {
      setDeleting(false)
      setConfirmDelete(false)
      setError(userMessage(err, 'Failed to delete collection.'))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={saving || deleting ? undefined : onClose}
      // Roomier than xs so the category picker can show long nested labels
      // (#1566) — same width class as EditImageModal.
      maxWidth="sm"
      fullWidth
      TransitionProps={{ onEntered: handleEntered }}
    >
      {/* The actions sit beside the title, not inside the h2 — a button in
          the heading would leak into the dialog's accessible name. */}
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', pr: 2 }}>
        <DialogTitle sx={{ flex: context ? '1 1 max-content' : 1, minWidth: 0 }}>
          {/* "File Collection" is the curator-without-edit-rights case — the
              epic #2091 decision-12 verb under collection homes (#2102). */}
          {course
            ? isEdit
              ? 'Edit Course Collection'
              : 'New Course Collection'
            : personal
              ? isEdit
                ? 'Edit Personal Collection'
                : 'New Personal Collection'
              : isEdit
                ? canEditMeta
                  ? 'Edit Collection'
                  : collectionHomesEnabled
                    ? 'Move to a course category'
                    : 'File Collection'
                : 'New Collection'}
        </DialogTitle>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', ml: 'auto' }}>
          {visibility !== 'private' && (canHideCollection || hidden || categoryHidden) && (
            <VisibilityStateMenu
              noun="collection"
              contextKey={collection?.id}
              hidden={hidden}
              onToggle={setHidden}
              inheritedHidden={categoryHidden}
              inheritedLabel="Hidden by Category"
              inheritedTooltip="This collection is hidden because its category is hidden."
              disabled={saving || deleting || !canHideCollection}
            />
          )}
          {isEdit && onViewCollection && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<Collections />}
              onClick={handleViewCollection}
              disabled={saving || deleting}
            >
              View Collection
            </Button>
          )}
        </Box>
      </Box>
      <DialogContent>
        {!canEditMeta && (
          <Alert severity="info" sx={{ mb: 1 }} data-testid="filing-only-note">
            {personal
              ? 'You can moderate student visibility. Only the owner can edit the details.'
              : 'You can categorize or hide this collection; only its owner can edit the details.'}
          </Alert>
        )}
        {/* Type leads — it's the most consequential option and immutable
            after creation (#1567). `mb: 2` balances the gap above it so the
            section sits evenly between the title and the name field. */}
        <Box sx={{ mt: 1, mb: 3 }}>
          <Typography variant="subtitle2" component="p" gutterBottom>
            Type
          </Typography>
          {isEdit ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {/* Shared type pill — red outline/text on white + icon (#1567). */}
              <CollectionTypeChip type={type} />
              <Typography variant="caption" color="text.secondary">
                The type cannot be changed after creation.
              </Typography>
            </Box>
          ) : (
            <RadioGroup
              aria-label="Collection type"
              value={type}
              onChange={(e) => setType(e.target.value as CollectionType)}
            >
              {/* Sequence first — the dominant teaching flow (#1567). */}
              {(['sequence', 'synchronized'] as const).map((t) => (
                <FormControlLabel
                  key={t}
                  value={t}
                  control={<Radio size="small" />}
                  disabled={typesAtLimit?.has(t)}
                  label={
                    <Box>
                      <Typography variant="body2">{COLLECTION_TYPE_LABELS[t]}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {TYPE_HELP[t]}
                      </Typography>
                      {typesAtLimit?.has(t) && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          You've reached the limit of {STUDENT_MAX_COLLECTIONS_PER_TYPE} {t}{' '}
                          collections.
                        </Typography>
                      )}
                    </Box>
                  }
                  sx={{ alignItems: 'flex-start', mb: 0.5 }}
                />
              ))}
            </RadioGroup>
          )}
        </Box>

        <TextField
          inputRef={inputRef}
          autoFocus
          margin="dense"
          label="Collection name"
          fullWidth
          variant="outlined"
          value={name}
          disabled={!canEditMeta}
          error={nameTooLong}
          helperText={nameTooLong ? 'Name must be 255 characters or fewer' : undefined}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleSubmit()
            }
          }}
        />
        <TextField
          margin="dense"
          label="Description"
          fullWidth
          multiline
          minRows={2}
          variant="outlined"
          value={description}
          disabled={!canEditMeta}
          onChange={(e) => setDescription(e.target.value)}
        />

        {course && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {categoryHidden
              ? 'Hidden by category. Students cannot see this collection.'
              : hidden
                ? canHideCollection
                  ? 'Students cannot see this collection until you choose Hidden → Show collection.'
                  : 'Hidden from students.'
                : 'Shown to students who meet both the category and audience requirements.'}
          </Typography>
        )}
        <Box sx={{ mt: 2 }}>
          <AccessLevelField
            item="collection"
            audienceLabel={course ? 'Audience' : undefined}
            allowRestricted={!personal}
            allowPrivate={!course}
            audience={visibility}
            hidden={hidden}
            onAudienceChange={applyAudience}
            role={currentUser?.role}
            userId={currentUser?.id}
            accessLevelsEnabled={personal || accessLevelsEnabled === true}
            canChangeScope={canEditMeta && canChangeScope}
            hasCoOwners={(collection?.owners.length ?? 0) > 1}
            // Legacy contract (homes off): on edit a filed collection can't
            // go Private until it's unfiled; on create the pick is cleared
            // instead. Under collection homes the pick itself is the staged
            // unfile (#2102 follow-up) — keyed on the baseline filing so the
            // consequence caption survives the staged clear. The combined
            // action is curators-only (students/staff get no move handler,
            // so their staged unfile could never run — #2126 review) and
            // needs a user owner: a program-owned-only collection can never
            // be Private, and the chain would otherwise hide + unfile it
            // before the final PATCH rejects (#2126 review).
            filed={isEdit && categoryId != null}
            unfileOnPrivate={
              !course &&
              collectionHomesEnabled === true &&
              canFile &&
              isEdit &&
              (collection?.owners ?? []).some((owner) => owner.kind === 'user') &&
              (baseline?.categoryId ?? null) != null
            }
            // Epic #2091 decision 11: a holder can never be Private — even
            // unfiled (unfiling a holder lands Hidden, not Private-eligible).
            holdsImages={(collection?.homedCount ?? 0) > 0}
            programs={programs}
            groups={groups}
            selectedProgramIds={selectedProgramIds}
            selectedGroupIds={selectedGroupIds}
            onProgramToggle={toggleProgram}
            onGroupToggle={toggleGroup}
            attachableProgramIds={attachableProgramIds}
            currentProgramIds={currentProgramIds}
            currentGroupIds={currentGroupIds}
          />
        </Box>

        {/* Category filing follows the audience and renders only for roles
            the move endpoint allows (#1566). The picker's inline
            add/rename/hide affordances match the shared move dialog's. A
            Private collection is never in Browse (epic #1975 §5), so the
            picker does not render while the audience is Private — picking
            Private clears the staged filing on the way in. */}
        {canFile && visibility !== 'private' && (
          <Box sx={{ mt: 2 }}>
            {/* Under homes the create picker renders the standard root row
                (#2102 follow-up): selectable, the shared 'None (top-level)
                category' label, add-child button on the right — matching the
                image dialogs instead of the legacy '+ New top-level
                category' row. Edit keeps the blank non-selectable anchor row
                (unfiling is structural); the flag-off layout is unchanged. */}
            <CategoryPickerSelect
              categories={categories}
              value={categoryId == null ? null : categoryDestination(categoryId)}
              onChange={(d) => setCategoryId(destinationToCategoryId(d))}
              includeRoot={!course && (isEdit || collectionHomesEnabled === true)}
              rootLabel={
                collectionHomesEnabled === true
                  ? isEdit
                    ? 'No category'
                    : 'None (top-level) category'
                  : 'None. Access in Collections.'
              }
              blankRootRow={collectionHomesEnabled === true && isEdit}
              placeholder={
                !course && (isEdit || collectionHomesEnabled === true)
                  ? undefined
                  : 'Select a category'
              }
              onAddCategory={onAddCategory}
              onEditCategory={onEditCategory}
              onToggleVisibility={onToggleVisibility}
              programs={programs}
              groups={groups}
            />
            {course && categoryId == null && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Choose a category to place this collection in Browse.
              </Typography>
            )}
            {inheritedScope && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Category restrictions still apply. Students must also have access to this category.
              </Typography>
            )}
          </Box>
        )}

        {error && (
          <Alert
            severity={conflict ? 'warning' : 'error'}
            sx={{ mt: 2 }}
            onClose={() => setError(null)}
            action={
              conflict ? (
                <Button color="inherit" size="small" onClick={handleReloadConflict}>
                  Reload
                </Button>
              ) : undefined
            }
          >
            {error}
          </Alert>
        )}

        {isEdit && onDelete && (
          <>
            <Divider sx={{ my: 2 }} />
            <Box>
              <Button
                size="small"
                color="error"
                variant={confirmDelete ? 'contained' : 'outlined'}
                onClick={() => void handleDelete()}
                disabled={saving || deleting}
                fullWidth
              >
                {confirmDelete ? 'Confirm Delete Collection' : 'Delete Collection'}
              </Button>
              {confirmDelete && (
                <>
                  <Typography
                    variant="caption"
                    color="error"
                    sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
                  >
                    {!collectionHomesEnabled
                      ? 'The images it references are not deleted. This action cannot be undone.'
                      : deleteImpact == null
                        ? 'Images that live in this collection move to Recently deleted; images it only links are not deleted. This action cannot be undone.'
                        : deleteImpact.homed_count > 0
                          ? `${deleteImpact.homed_count} ${
                              deleteImpact.homed_count === 1 ? 'image lives' : 'images live'
                            } in this collection — ${
                              deleteImpact.homed_count === 1 ? 'it moves' : 'they move'
                            } to Recently deleted, where an admin can restore ${
                              deleteImpact.homed_count === 1 ? 'it' : 'them'
                            }. ${
                              deleteImpact.linked_count === 1
                                ? '1 linked member is'
                                : `${deleteImpact.linked_count} linked members are`
                            } removed with the collection. This action cannot be undone.`
                          : deleteImpact.linked_count > 0
                            ? `${
                                deleteImpact.linked_count === 1
                                  ? 'Its 1 linked member is removed'
                                  : `Its ${deleteImpact.linked_count} linked members are removed`
                              }, but the images themselves are not deleted. This action cannot be undone.`
                            : 'The images it references are not deleted. This action cannot be undone.'}
                  </Typography>
                  {deleteImpact != null &&
                    (() => {
                      const summary = linkedElsewhereSummary(deleteImpact.linked_elsewhere)
                      return summary != null ? (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
                        >
                          Some of these images are also linked in other collections ({summary}) —
                          the links remain and the images reappear there if restored.
                        </Typography>
                      ) : null
                    })()}
                </>
              )}
            </Box>
          </>
        )}
      </DialogContent>
      {confirmView && (
        <Box
          data-testid="unsaved-changes-bar"
          sx={{
            px: 3,
            py: 1.5,
            bgcolor: 'warning.light',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Typography variant="body2">
            You have unsaved changes. Discard and view collection?
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, ml: 2, flexShrink: 0 }}>
            <Button size="small" onClick={() => setConfirmView(false)}>
              Cancel
            </Button>
            <Button
              size="small"
              variant="contained"
              color="warning"
              onClick={onViewCollection}
              disabled={saving || deleting}
            >
              Discard &amp; View
            </Button>
          </Box>
        </Box>
      )}
      <DialogActions>
        <Button size="small" onClick={onClose} disabled={saving || deleting}>
          Cancel
        </Button>
        <Button size="small" onClick={handleSubmit} variant="contained" disabled={!canSubmit}>
          {isEdit ? 'Save' : 'Create'}
        </Button>
      </DialogActions>
      {/* Unhiding gates Save behind the table flow's ShowItemConfirmDialog —
          it portals on top of this dialog, naming the audience the draft
          restores. Cancel returns the staged flag to hidden; confirm commits
          the pending save. */}
      <ShowItemConfirmDialog
        open={confirmShow}
        item="collection"
        name={name.trim()}
        domainsEnabled={course || personal}
        categoryId={categoryId}
        categories={categories}
        visibility={visibility}
        programIds={restricted ? Array.from(selectedProgramIds) : []}
        groupIds={restricted ? Array.from(selectedGroupIds) : []}
        programs={programs}
        groups={groups}
        busy={saving}
        onConfirm={() => {
          setConfirmShow(false)
          void submitValues(buildValues())
        }}
        onCancel={() => {
          setConfirmShow(false)
          setHidden(true)
        }}
      />
    </Dialog>
  )
}
