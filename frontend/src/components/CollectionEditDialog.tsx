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
import { isCategoryHiddenInTree } from '../treeUtils'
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

export default function CollectionEditDialog({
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
  const auth = useContext(AuthContext)
  const currentUser = auth?.currentUser ?? null
  // Filing into a category is curatorial (admin/instructor), matching the
  // move endpoint's authority — owners of other roles get no picker (#1566).
  const canFile = currentUser?.role === 'admin' || currentUser?.role === 'instructor'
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
    // Create default: Private — a wider audience is a deliberate pick. The
    // exception is a curator while the access-levels flag is off, whose
    // Private writes the API still rejects (#1981): that create keeps the
    // older Hidden default — `visibility='public'` with `hidden` set.
    const hiddenDefault = source == null && canFile && accessLevelsEnabled !== true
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

  // Epic #2091 decision 11: a holder can never be Private — even unfiled
  // (unfiling a holder lands Hidden, not Private-eligible).
  const holdsImages = (collection?.homedCount ?? 0) > 0
  // `private_no_owners` (epic #1975): a program-owned-only record can never
  // be Private — program ownership never grants Private access.
  const hasUserOwner = (collection?.owners ?? []).some((owner) => owner.kind === 'user')
  // Collection-homes unfiling verb (#2102 follow-up): the Private pick on a
  // filed collection IS the staged unfile — keyed on the baseline filing so
  // the consequence note survives the staged clear. The combined action is
  // curators-only (students/staff get no move handler, so their staged
  // unfile could never run — #2126 review) and needs a user owner: a
  // program-owned-only collection can never be Private, and the chain would
  // otherwise hide + unfile it before the final PATCH rejects (#2126
  // review).
  const unfileOnPrivate =
    collectionHomesEnabled === true &&
    canFile &&
    isEdit &&
    hasUserOwner &&
    (baseline?.categoryId ?? null) != null

  // The audience radio writes `visibility` only — `hidden` rides the header
  // state trigger (#2028). Where the Private pick is itself the staged
  // unfile (the homes verb) or the form is a create — where Private is
  // always unfiled — it clears the filing on the way in. Elsewhere on edit
  // it keeps the pick so the filed state surfaces as a conflict note under
  // the option rather than silently unfiled on save (#2150 follow-up).
  // On edit the picker nests under every filing-capable audience — Public
  // and Restricted (a Restricted collection is as much a filed course
  // collection as a Public one; only Private is barred from filing) — so a
  // staged pick stays visible and editable while moving between them, and
  // Private remains the only picker-less audience.
  const applyAudience = (next: CollectionVisibility) => {
    setVisibility(next)
    if (next === 'private') {
      if (!isEdit || unfileOnPrivate || baseline?.visibility === 'private') setCategoryId(null)
    }
    // Restore the Browse scope on create, or the record's own filing when
    // leaving the staged-Private unfile under collection homes. Otherwise a
    // null pick is deliberate (the picker's selectable None) and an
    // audience flip must not undo it (#2126 review).
    else if (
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
  // Conflict-as-note (#2150 follow-up): an unsaveable Private pick stays
  // selected and names its blocker under the option — Save greys until the
  // combination resolves (unhide, empty the holder, unfile). The conditions
  // mirror the notes AccessLevelField renders under `conflictNotes`. The
  // staged `hidden` flag always conflicts (private × hidden can never be a
  // stored state), while the state conflicts only apply to a NEW Private
  // choice — a baseline-Private record (a legacy filed-private row, or a
  // private holder after uploads homed into it) must not have its
  // name/description edits held hostage.
  const privateIsNew = baseline?.visibility !== 'private'
  const privateBlocked =
    visibility === 'private' &&
    (hidden ||
      (privateIsNew &&
        ((isEdit && !hasUserOwner) ||
          holdsImages ||
          (isEdit && categoryId != null && !unfileOnPrivate))))
  // Collections never sit top-level: a Public audience without a category
  // can't be saved — the picker offers 'None (top-level) category' as a
  // legitimate staging state (a Private pick needs it) but Save greys
  // while the combination stands. Gated on `canFile` — the picker is the
  // only in-dialog fix, so a non-filing editor isn't held hostage.
  const unfiledPublicBlocked = canFile && visibility === 'public' && categoryId == null
  // Unfiling a holder lands Hidden — the move endpoint forces it (epic
  // #2091 decision 12), so a Visible draft saves as a hidden collection
  // and a confirmed Show in the same save is silently reversed. The
  // dedicated Convert to personal collection flow exists to make that
  // consequence deliberate; the dialog refuses to stage the same move
  // silently. Gated on the staged transition (filed baseline → None
  // pick) — a resting unfiled holder isn't hostage for a rename.
  const unfiledHolderBlocked =
    canFile &&
    isEdit &&
    holdsImages &&
    visibility !== 'private' &&
    categoryId == null &&
    baseline?.categoryId != null
  const canSubmit =
    name.trim().length > 0 &&
    !nameTooLong &&
    !scopeMissing &&
    !privateBlocked &&
    !unfiledPublicBlocked &&
    !unfiledHolderBlocked &&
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
  const categoryHidden = isEdit && isCategoryHiddenInTree(categories, categoryId)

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
        <DialogTitle sx={{ flex: 1, minWidth: 0 }}>
          {/* "File Collection" is the curator-without-edit-rights case — the
              epic #2091 decision-12 verb under collection homes (#2102). */}
          {isEdit
            ? canEditMeta
              ? 'Edit Collection'
              : collectionHomesEnabled
                ? 'Move to a different category'
                : 'File Collection'
            : 'New Collection'}
        </DialogTitle>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0, ml: 'auto' }}>
          {/* Hidden rides this header control (#2028) — the #2150 state
              trigger, same as the page headers. The "Visible to" group below
              only lists audiences. A collection filed inside a hidden
              category reports the locked "Hidden by Category" state. The
              trigger stays live while Private is selected — a staged
              private × hidden combination is the caller's conflict note +
              greyed Save, and the trigger is how it resolves (#2150
              follow-up). */}
          {(canHideCollection || hidden || categoryHidden) && (
            <VisibilityStateMenu
              noun="collection"
              hidden={hidden}
              inheritedHidden={categoryHidden}
              inheritedLabel="Hidden by Category"
              inheritedTooltip="This collection is hidden because its category is hidden."
              onToggle={setHidden}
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
            You can categorize or hide this collection; only its owner can edit the details.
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

        {/* Visible to sits directly beneath the description (#2102
            follow-up) — the audience decides whether a filing control even
            appears below it. */}
        <Box sx={{ mt: 2 }}>
          <AccessLevelField
            item="collection"
            audience={visibility}
            hidden={hidden}
            onAudienceChange={applyAudience}
            role={currentUser?.role}
            userId={currentUser?.id}
            accessLevelsEnabled={accessLevelsEnabled === true}
            canChangeScope={canEditMeta && canChangeScope}
            hasCoOwners={(collection?.owners.length ?? 0) > 1}
            // Conflict-as-note mode (#2150 follow-up): state conflicts —
            // filed without the unfile verb, holder, hidden — stay
            // selectable; the pick names its blocker in an info note and
            // Save greys until it resolves, instead of a disabled radio.
            // The state conflicts only describe a NEW Private pick — a
            // baseline-Private record isn't warned about a state it already
            // legitimately holds (a private holder is normal once uploads
            // home into it).
            conflictNotes
            filed={isEdit && categoryId != null && privateIsNew && hasUserOwner}
            unfileOnPrivate={unfileOnPrivate}
            holdsImages={holdsImages && privateIsNew}
            extraPrivateNotes={
              privateIsNew && isEdit && !hasUserOwner
                ? ["A collection owned only by a program can't be Private."]
                : undefined
            }
            // The Category picker nests under the selected audience so the
            // filing reads as part of that choice (#2150 follow-up). It
            // renders under Public and Restricted alike — on edit both are
            // filing-capable (only Private can never be filed), on create a
            // curator's Restricted filing is required — while picking
            // Private hides it (and a filed Private pick is itself the
            // staged unfile).
            selectionChildren={
              canFile && visibility !== 'private' ? (
                <Box sx={{ mt: 1 }}>
                  {/* Under homes both modes render the standard root row
                      (#2102 follow-up): selectable 'None (top-level)
                      category' — picking it on edit stages the unfile —
                      with the add-child button on the right, matching the
                      image dialogs. The flag-off layout keeps the legacy
                      'None. Access in Collections.' label. */}
                  <CategoryPickerSelect
                    categories={categories}
                    value={categoryId == null ? null : categoryDestination(categoryId)}
                    onChange={(d) => setCategoryId(destinationToCategoryId(d))}
                    includeRoot={isEdit || collectionHomesEnabled === true}
                    rootLabel={
                      collectionHomesEnabled === true
                        ? 'None (top-level) category'
                        : 'None. Access in Collections.'
                    }
                    placeholder={
                      isEdit || collectionHomesEnabled === true ? undefined : 'Select a category'
                    }
                    onAddCategory={onAddCategory}
                    onEditCategory={onEditCategory}
                    onToggleVisibility={onToggleVisibility}
                    programs={programs}
                    groups={groups}
                  />
                  {unfiledPublicBlocked && (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Public collections are filed in a category — pick one, or choose a different
                      audience.
                    </Alert>
                  )}
                  {unfiledHolderBlocked && (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Unfiling this collection hides it — it holds images. Use Convert to personal
                      collection instead, or pick a category.
                    </Alert>
                  )}
                </Box>
              ) : undefined
            }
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
