import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import InputAdornment from '@mui/material/InputAdornment'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemButton from '@mui/material/ListItemButton'
import ListItemText from '@mui/material/ListItemText'
import ListSubheader from '@mui/material/ListSubheader'
import TextField from '@mui/material/TextField'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import LibraryAddIcon from '@mui/icons-material/LibraryAdd'
import SearchIcon from '@mui/icons-material/Search'
import { AuthContext } from '../authContextValue'
import {
  COLLECTIONS_AT_CAP_TOOLTIP,
  COLLECTION_TYPE_LABELS,
  collectionImageCap,
  STUDENT_SEQUENCE_MAX_IMAGES,
  studentTypesAtCap,
  SYNCHRONIZED_MAX_IMAGES,
} from '../collectionUtils'
import type { Category, CollectionSummary, CollectionType, Group, Program } from '../types'
import AccessCue from './AccessCue'
import { buildCategoryPaths } from './CategoryBreadcrumb'
import CollectionEditDialog, {
  type CollectionEditDialogProps,
  type CollectionFormValues,
} from './CollectionEditDialog'

export interface AddToCollectionDialogProps {
  defaultType?: CollectionType
  slotMode?: boolean
  open: boolean
  onClose: () => void
  /** Images to add; the viewer passes one, multi-select (#1418) passes many. */
  imageIds: number[]
  /** Collections the caller may edit (`useEditableCollections`). */
  collections: CollectionSummary[]
  loading: boolean
  error: string | null
  programs?: Program[]
  groups?: Group[]
  categories?: Category[]
  /** `accessLevels` deployment flag (#1981), threaded to the create editor. */
  accessLevelsEnabled?: boolean
  domainsEnabled?: boolean
  onAddCategory?: CollectionEditDialogProps['onAddCategory']
  onEditCategory?: CollectionEditDialogProps['onEditCategory']
  onToggleVisibility?: CollectionEditDialogProps['onToggleVisibility']
  /**
   * Add the images to `collection`. Resolve `true` to close the dialog; resolve
   * `false` to keep it open (the caller has already reported the outcome).
   */
  onAdd: (collection: CollectionSummary) => Promise<boolean>
  /** Create a new collection holding the images; reject to show the message in the form. */
  onCreate: (values: CollectionFormValues) => Promise<void>
}

interface CollectionGroup {
  key: 'personal' | 'course' | 'mine' | 'program' | 'other'
  label: string
  items: CollectionSummary[]
}

export const CAP_REACHED_TOOLTIP = `Synchronized collections hold at most ${SYNCHRONIZED_MAX_IMAGES} images.`
const STUDENT_SEQUENCE_CAP_REACHED_TOOLTIP = `Students can add at most ${STUDENT_SEQUENCE_MAX_IMAGES} images to a sequence collection.`

export default function AddToCollectionDialog({
  defaultType,
  slotMode = false,
  open,
  onClose,
  imageIds,
  collections,
  loading,
  error,
  programs = [],
  groups = [],
  categories = [],
  accessLevelsEnabled,
  domainsEnabled,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  onAdd,
  onCreate,
}: AddToCollectionDialogProps) {
  const auth = useContext(AuthContext)
  const currentUser = auth?.currentUser ?? null
  const typesAtLimit = studentTypesAtCap(collections, currentUser)
  const bothTypesAtLimit = typesAtLimit.size === 2
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const prevOpen = useRef(false)
  useEffect(() => {
    if (open && !prevOpen.current) {
      setQuery('')
      setBusyId(null)
      setCreateOpen(false)
    }
    prevOpen.current = open
  }, [open])

  const paths = useMemo(
    () => (open && domainsEnabled ? buildCategoryPaths(categories) : null),
    [open, domainsEnabled, categories],
  )
  const sections = useMemo<CollectionGroup[]>(() => {
    const needle = query.trim().toLowerCase()
    const matching = collections.filter(
      (c) => needle.length === 0 || c.name.toLowerCase().includes(needle),
    )
    if (domainsEnabled) {
      const course: CollectionGroup = {
        key: 'course',
        label: 'Course Collections',
        items: matching.filter((c) => c.categoryId != null),
      }
      const personal: CollectionGroup = {
        key: 'personal',
        label: 'Personal Collections',
        items: matching.filter((c) => c.categoryId == null),
      }
      const courseFirst = currentUser?.role === 'admin' || currentUser?.role === 'instructor'
      return (courseFirst ? [course, personal] : [personal, course]).filter(
        (s) => s.items.length > 0,
      )
    }
    const mine: CollectionSummary[] = []
    const program: CollectionSummary[] = []
    const other: CollectionSummary[] = []
    for (const c of matching) {
      if (c.owners.some((o) => o.kind === 'user' && o.userId === currentUser?.id)) mine.push(c)
      else if (c.owners.some((o) => o.kind === 'program')) program.push(c)
      else other.push(c)
    }
    return [
      { key: 'mine' as const, label: 'Owned by me', items: mine },
      { key: 'program' as const, label: 'Program collections', items: program },
      { key: 'other' as const, label: 'Other collections', items: other },
    ].filter((s) => s.items.length > 0)
  }, [collections, currentUser?.id, currentUser?.role, domainsEnabled, query])

  const busy = busyId !== null
  const imageWord = imageIds.length === 1 ? 'image' : `${imageIds.length} images`

  const handlePick = async (collection: CollectionSummary) => {
    if (busy) return
    setBusyId(collection.id)
    try {
      const done = await onAdd(collection)
      if (done) onClose()
    } finally {
      setBusyId(null)
    }
  }

  const handleCreate = async (values: CollectionFormValues) => {
    await onCreate(values)
    setCreateOpen(false)
    onClose()
  }

  const showEmpty = !loading && !error && collections.length === 0
  const showNoMatch = !loading && !error && collections.length > 0 && sections.length === 0

  return (
    <>
      <Dialog
        open={open}
        onClose={busy ? undefined : onClose}
        maxWidth={domainsEnabled ? 'sm' : 'xs'}
        fullWidth
        TransitionProps={{
          // Skip the filter autofocus if the create dialog already opened on
          // top, otherwise it would pull focus away from the nested form.
          onEntered: () => {
            if (!createOpen) inputRef.current?.focus()
          },
        }}
        aria-labelledby="add-to-collection-title"
      >
        <DialogTitle id="add-to-collection-title">Add to Collection</DialogTitle>
        <DialogContent sx={{ pt: 0 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Choose a collection for {imageIds.length === 1 ? 'this' : 'these'} {imageWord}.
          </Typography>
          <TextField
            inputRef={inputRef}
            size="small"
            fullWidth
            placeholder="Filter collections"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={loading || collections.length === 0}
            slotProps={{
              htmlInput: { 'aria-label': 'Filter collections' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          <Box sx={{ minHeight: 160, maxHeight: 360, overflowY: 'auto', mt: 1 }}>
            {loading && (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress size={28} aria-label="Loading collections" />
              </Box>
            )}
            {!loading && error && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {error}
              </Alert>
            )}
            {showEmpty && (
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ py: 3, textAlign: 'center' }}
              >
                You don't have a collection you can add to yet.
              </Typography>
            )}
            {showNoMatch && (
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ py: 3, textAlign: 'center' }}
              >
                No collections match “{query.trim()}”.
              </Typography>
            )}
            {!loading &&
              !error &&
              sections.map((section) => (
                <List
                  key={section.key}
                  dense
                  disablePadding
                  aria-label={section.label}
                  subheader={
                    <ListSubheader
                      disableGutters
                      sx={{
                        lineHeight: '36px',
                        fontWeight: 600,
                        color: 'text.primary',
                        borderBottom: 1,
                        borderColor: 'divider',
                      }}
                    >
                      {section.label}
                    </ListSubheader>
                  }
                >
                  {section.items.map((collection) => {
                    const cap = collectionImageCap(collection.type, currentUser?.role)
                    const full =
                      cap != null &&
                      (slotMode
                        ? collection.imageCount + imageIds.length > cap
                        : collection.imageCount >= cap)
                    const disabled = full || busy
                    const fullTooltip =
                      collection.type === 'synchronized'
                        ? CAP_REACHED_TOOLTIP
                        : STUDENT_SEQUENCE_CAP_REACHED_TOOLTIP
                    const countText = `${collection.imageCount} ${
                      collection.imageCount === 1 ? 'image' : 'images'
                    }`
                    const segment =
                      collection.categoryId == null ? undefined : paths?.get(collection.categoryId)
                    const path = segment
                      ? [...segment.ancestors, segment.category].map((c) => c.label).join(' / ')
                      : section.key === 'course'
                        ? 'Category unavailable'
                        : null
                    const owned = collection.owners.some(
                      (o) => o.kind === 'user' && o.userId === currentUser?.id,
                    )
                    return (
                      <ListItem key={collection.id} disablePadding>
                        <Tooltip title={full ? fullTooltip : ''}>
                          <span style={{ display: 'block', width: '100%' }}>
                            <ListItemButton
                              disabled={disabled}
                              onClick={() => void handlePick(collection)}
                              aria-label={`Add to ${collection.name}${path ? ` in ${path}` : ''}`}
                              sx={{ borderRadius: 1, px: { xs: 0.5, sm: 1.5 }, gap: 1 }}
                            >
                              <ListItemText
                                primary={collection.name}
                                secondary={
                                  <Box
                                    component="span"
                                    sx={{
                                      display: 'flex',
                                      alignItems: { xs: 'flex-start', sm: 'center' },
                                      flexDirection: { xs: 'column', sm: 'row' },
                                      gap: 0.5,
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    {path && <span>{path}</span>}
                                    {path && (
                                      <Box
                                        component="span"
                                        aria-hidden
                                        sx={{ display: { xs: 'none', sm: 'inline' } }}
                                      >
                                        ·
                                      </Box>
                                    )}
                                    <Box
                                      component="span"
                                      sx={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 0.5,
                                      }}
                                    >
                                      {domainsEnabled && (
                                        <AccessCue
                                          variant="icon"
                                          viewer={currentUser}
                                          owned={owned}
                                          visibility={collection.visibility}
                                          hidden={collection.hidden}
                                          accessLevel={collection.accessLevel}
                                        />
                                      )}
                                      {countText}
                                    </Box>
                                  </Box>
                                }
                                slotProps={{
                                  primary: { sx: { overflowWrap: 'anywhere' } },
                                  secondary: { sx: { overflowWrap: 'anywhere' } },
                                }}
                              />
                              {busyId === collection.id ? (
                                <CircularProgress size={18} sx={{ ml: 1 }} />
                              ) : (
                                <Chip
                                  label={COLLECTION_TYPE_LABELS[collection.type]}
                                  size="small"
                                  variant="outlined"
                                  color="primary"
                                  sx={{ flexShrink: 0 }}
                                />
                              )}
                            </ListItemButton>
                          </span>
                        </Tooltip>
                      </ListItem>
                    )
                  })}
                </List>
              ))}
          </Box>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between' }}>
          <Tooltip title={bothTypesAtLimit ? COLLECTIONS_AT_CAP_TOOLTIP : ''}>
            <span>
              <Button
                size="small"
                startIcon={<LibraryAddIcon />}
                onClick={() => setCreateOpen(true)}
                disabled={busy || bothTypesAtLimit}
              >
                New Collection…
              </Button>
            </span>
          </Tooltip>
          <Button size="small" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
      <CollectionEditDialog
        context={domainsEnabled ? 'all' : undefined}
        open={open && createOpen}
        onClose={() => setCreateOpen(false)}
        collection={null}
        defaultType={defaultType}
        programs={programs}
        groups={groups}
        typesAtLimit={typesAtLimit}
        categories={categories}
        accessLevelsEnabled={accessLevelsEnabled}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        onSave={handleCreate}
      />
    </>
  )
}
