import { useContext, useEffect, useId, useMemo, useState } from 'react'
import { CollectionDomainsContext } from '../useFeatures'
import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import IconButton from '@mui/material/IconButton'
import InputLabel from '@mui/material/InputLabel'
import ListItemText from '@mui/material/ListItemText'
import ListSubheader from '@mui/material/ListSubheader'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import AddIcon from '@mui/icons-material/Add'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import ViewCarouselIcon from '@mui/icons-material/ViewCarousel'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Visibility from '@mui/icons-material/Visibility'
import type { SelectChangeEvent } from '@mui/material/Select'
import type { Category, CollectionSummary, Group, Program } from '../types'
import { narrowGroupIds, narrowProgramIds } from '../categoryUtils'
import { getVisibilityColors } from '../theme'
import { MAX_DEPTH } from '../types'
import { useColorMode } from '../useColorMode'
import AccessCue from './AccessCue'
import AddCategoryDialog from './AddCategoryDialog'
import { isCategoryHiddenInTree } from '../treeUtils'
import CategoryRestrictionIcons from './CategoryRestrictionIcons'
import EditCategoryDialog from './EditCategoryDialog'
import { fetchCollections } from '../api'
import { apiCollectionSummaryToSummary, canCollectionBeHome } from '../collectionUtils'
import {
  flattenCategoryOptions,
  flattenDestinationOptions,
  formatCategoryItemCounts,
  getAncestorHiddenIds,
  type DestinationOption,
  type FlatCategoryOption,
  type PickerDestination,
} from './categoryOptionUtils'
import { useCategoryTreeExpansionPreferences } from '../useCategoryTreeExpansionPreferences'

function collectDescendantIds(node: Category): Set<number> {
  const ids = new Set<number>([node.id])
  for (const child of node.children) {
    for (const id of collectDescendantIds(child)) {
      ids.add(id)
    }
  }
  return ids
}

function findCategoryById(nodes: Category[], id: number): Category | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findCategoryById(node.children, id)
    if (found) return found
  }
  return null
}

// Sentinel value so MUI fires onChange even when external value is already null
const ROOT_VALUE = '__root__'
const ADD_ROOT_VALUE = '__add_root__'
// Select values are namespaced strings because category and collection ids
// share the same numeric space.
const encodeCategory = (id: number) => `cat:${id}`
const encodeCollection = (id: number) => `col:${id}`

// PickerDestination and its category-only helpers live in
// categoryOptionUtils.ts (react-refresh: component files export components only).
interface CategoryPickerSelectProps {
  categories: Category[]
  value: PickerDestination | null
  onChange: (destination: PickerDestination | null) => void
  label?: string
  excludeCategoryId?: number
  includeRoot?: boolean
  /** Epic #2091/#2098: list home-capable collections (sequence, admin/
   *  instructor/program-owned, never Private, caller may edit) as selectable
   *  leaves under their filing categories, plus a "Personal" group for the
   *  caller's own unfiled collections that hold images. Off → unchanged
   *  category-only picker. Mirrors server validation (422/403); UX only. */
  includeCollections?: boolean
  /** Text for the null/root filing option. */
  rootLabel?: string
  /** Renders the root row visually blank and NON-selectable (#2102): a
   *  presentation-only spacer anchoring the top-level add-child affordance,
   *  not a filing destination. rootLabel no longer appears in the dropdown —
   *  it only names the unfiled state in the collapsed select (muted, not
   *  italic) when the current value is root. */
  blankRootRow?: boolean
  /** Text shown in the collapsed select when value is null. Works with both includeRoot={true} (e.g. BulkEditImagesModal — placeholder shows initially, root option still available in dropdown) and includeRoot={false} (null means "no selection" only). */
  placeholder?: string
  /** Disables the select — e.g. a Private collection is never filed (#1982). */
  disabled?: boolean
  /** When provided, a "+" button appears on each menu item to add a child category. */
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => Promise<number | void>
  /** When provided, a delete button appears on each menu item to delete that category. */
  onDeleteCategory?: (categoryId: number) => Promise<void>
  /** When provided, a pencil button appears on each menu item to rename that category. */
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => Promise<void>
  /** When provided, a visibility toggle appears on each menu item. */
  onToggleVisibility?: (categoryId: number) => Promise<void>
  /** Available programs for the add/edit category dialogs. */
  programs?: Program[]
  /** Available groups for the add/edit category dialogs. */
  groups?: Group[]
}

export default function CategoryPickerSelect({
  categories,
  value,
  onChange,
  label = 'Category',
  excludeCategoryId,
  includeRoot = true,
  rootLabel = 'None (top-level) category',
  blankRootRow = false,
  placeholder,
  disabled = false,
  includeCollections = false,
  onAddCategory,
  onDeleteCategory,
  onEditCategory,
  onToggleVisibility,
  programs,
  groups,
}: CategoryPickerSelectProps) {
  const labelId = useId()
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addParentId, setAddParentId] = useState<number | null>(null)
  const [addParentLabel, setAddParentLabel] = useState<string | undefined>(undefined)

  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)

  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editingOptId, setEditingOptId] = useState<number | null>(null)

  const options = useMemo((): DestinationOption[] => {
    let excludeIds: Set<number> | undefined
    if (excludeCategoryId != null) {
      const cat = findCategoryById(categories, excludeCategoryId)
      if (cat) {
        excludeIds = collectDescendantIds(cat)
      }
    }
    if (includeCollections) {
      return flattenDestinationOptions(categories, excludeIds)
    }
    return flattenCategoryOptions(categories, 0, excludeIds).map((o) => ({
      ...o,
      kind: 'category' as const,
      leafCount: 0,
    }))
  }, [categories, excludeCategoryId, includeCollections])

  // The "Personal" group (#2098): the caller's own unfiled collections that
  // hold images. Fetched once per mount — converts are rare mid-session, and
  // filed leaves ride the always-fresh `categories` prop.
  const domainsEnabled = useContext(CollectionDomainsContext)
  const [personalHomes, setPersonalHomes] = useState<CollectionSummary[]>([])
  useEffect(() => {
    if (!includeCollections || domainsEnabled) return
    let cancelled = false
    fetchCollections({ mine: true, uncategorized: true })
      .then((rows) => {
        if (cancelled || rows == null) return
        setPersonalHomes(
          rows
            .map(apiCollectionSummaryToSummary)
            .filter(
              (c) => canCollectionBeHome(c) && c.permissions.canEdit && (c.homedCount ?? 0) > 0,
            )
            .sort((a, b) => a.name.localeCompare(b.name)),
        )
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [includeCollections, domainsEnabled])

  const collectionLabelById = useMemo(() => {
    const map = new Map<number, string>()
    for (const o of options) {
      if (o.kind === 'collection' && o.collection) map.set(o.collection.id, o.collection.name)
    }
    for (const c of personalHomes) map.set(c.id, c.name)
    return map
  }, [options, personalHomes])

  const addSiblingNames = useMemo(
    () =>
      options
        .filter((o) => o.kind === 'category' && o.parentId === addParentId)
        .map((o) => o.label),
    [options, addParentId],
  )

  // Derive editingOpt from ID + options so it stays fresh without an extra render
  const editingOpt = useMemo(
    () =>
      editingOptId != null
        ? (options.find((o) => o.kind === 'category' && o.id === editingOptId) ?? null)
        : null,
    [editingOptId, options],
  )

  const editSiblingNames = useMemo(
    () =>
      editingOpt
        ? options
            .filter(
              (o) =>
                o.kind === 'category' &&
                o.parentId === editingOpt.parentId &&
                o.id !== editingOpt.id,
            )
            .map((o) => o.label)
        : [],
    [options, editingOpt],
  )

  const addInheritedProgramIds = useMemo(() => {
    if (addParentId == null) return []
    const ancestors: FlatCategoryOption[] = []
    let curId: number | null = addParentId
    while (curId != null) {
      const anc: FlatCategoryOption | undefined = options.find((o) => o.id === curId)
      if (!anc) break
      ancestors.push(anc)
      curId = anc.parentId
    }
    ancestors.reverse()
    return narrowProgramIds(ancestors)
  }, [addParentId, options])

  const inheritedProgramIds = useMemo(() => {
    if (!editingOpt) return []
    const ancestors: FlatCategoryOption[] = []
    let curParentId: number | null = editingOpt.parentId
    while (curParentId != null) {
      const ancestor: FlatCategoryOption | undefined = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      ancestors.push(ancestor)
      curParentId = ancestor.parentId
    }
    ancestors.reverse()
    return narrowProgramIds(ancestors)
  }, [editingOpt, options])

  const currentProgramIds = useMemo(() => editingOpt?.programIds ?? [], [editingOpt?.programIds])

  const addInheritedGroupIds = useMemo(() => {
    if (addParentId == null) return []
    const ancestors: FlatCategoryOption[] = []
    let curId: number | null = addParentId
    while (curId != null) {
      const anc: FlatCategoryOption | undefined = options.find((o) => o.id === curId)
      if (!anc) break
      ancestors.push(anc)
      curId = anc.parentId
    }
    ancestors.reverse()
    return narrowGroupIds(ancestors)
  }, [addParentId, options])

  const inheritedGroupIds = useMemo(() => {
    if (!editingOpt) return []
    const ancestors: FlatCategoryOption[] = []
    let curParentId: number | null = editingOpt.parentId
    while (curParentId != null) {
      const ancestor: FlatCategoryOption | undefined = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      ancestors.push(ancestor)
      curParentId = ancestor.parentId
    }
    ancestors.reverse()
    return narrowGroupIds(ancestors)
  }, [editingOpt, options])

  const currentGroupIds = useMemo(() => editingOpt?.groupIds ?? [], [editingOpt?.groupIds])

  const editAncestorHidden = useMemo(() => {
    if (!editingOpt) return false
    let curParentId: number | null = editingOpt.parentId
    while (curParentId != null) {
      const ancestor = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      if (ancestor.status === 'hidden') return true
      curParentId = ancestor.parentId
    }
    return false
  }, [editingOpt, options])

  const ancestorHiddenIds = useMemo(() => getAncestorHiddenIds(options), [options])
  const { visibleOptions, isExpanded, toggleExpanded } =
    useCategoryTreeExpansionPreferences(options)

  const selectValue =
    value == null
      ? placeholder
        ? ''
        : includeRoot
          ? ROOT_VALUE
          : ''
      : value.kind === 'root'
        ? ROOT_VALUE
        : value.kind === 'category'
          ? encodeCategory(value.categoryId)
          : encodeCollection(value.collectionId)

  const handleChange = (e: SelectChangeEvent<string>) => {
    const val = e.target.value
    if (val === ADD_ROOT_VALUE) return
    if (val === '') {
      onChange(null)
    } else if (val === ROOT_VALUE) {
      onChange({ kind: 'root' })
    } else if (val.startsWith('col:')) {
      onChange({ kind: 'collection', collectionId: Number(val.slice(4)) })
    } else {
      onChange({ kind: 'category', categoryId: Number(val.slice(4)) })
    }
  }

  const handleAddClick = (e: React.MouseEvent, parentId: number | null, parentLabel?: string) => {
    e.stopPropagation()
    e.preventDefault()
    setAddParentId(parentId)
    setAddParentLabel(parentLabel)
    setAddDialogOpen(true)
  }

  const handleAddCategory = async (
    categoryLabel: string,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => {
    if (onAddCategory) {
      const newId = await onAddCategory(categoryLabel, addParentId, programIds, groupIds, status)
      if (typeof newId === 'number') {
        onChange({ kind: 'category', categoryId: newId })
      }
    }
  }

  const handleEditClick = (e: React.MouseEvent, opt: FlatCategoryOption) => {
    e.stopPropagation()
    e.preventDefault()
    setEditingOptId(opt.id)
    setEditDialogOpen(true)
  }

  const handleEditSave = async (
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => {
    if (editingOpt && onEditCategory) {
      await onEditCategory(editingOpt.id, newLabel, programIds, groupIds, status)
    }
  }

  return (
    <>
      <FormControl fullWidth variant="outlined" disabled={disabled}>
        <InputLabel
          id={labelId}
          shrink={value != null || includeRoot || !!placeholder || undefined}
        >
          {label}
        </InputLabel>
        <Select
          value={selectValue}
          onChange={handleChange}
          label={label}
          labelId={labelId}
          displayEmpty={includeRoot || !!placeholder}
          renderValue={(selected) => {
            if (selected === ADD_ROOT_VALUE) {
              if (placeholder) return <em>{placeholder}</em>
              return ''
            }
            if (selected === '') {
              if (placeholder) return <em>{placeholder}</em>
              return ''
            }
            if (selected === ROOT_VALUE) {
              return blankRootRow ? (
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  {rootLabel}
                </Box>
              ) : (
                <em>{rootLabel}</em>
              )
            }
            if (selected.startsWith('col:')) {
              return collectionLabelById.get(Number(selected.slice(4))) ?? selected
            }
            const opt = options.find(
              (o) => o.kind === 'category' && encodeCategory(o.id) === selected,
            )
            return opt?.label ?? selected
          }}
        >
          {includeRoot &&
            (blankRootRow ? (
              // Blank root row (#2102): greyed-out and NON-selectable — it
              // is NOT a filing destination (unfiling lives in the manage-
              // structure dialog), it only anchors the top-level add-child
              // affordance. A MUI Select coerces every child into an option,
              // so `disabled` is the framework-native way to make the row
              // inert (skipped by arrow navigation, click-proof); the button
              // re-enables pointer events for itself. The collapsed select
              // still names the unfiled state via rootLabel (muted).
              <MenuItem value={ROOT_VALUE} disabled>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    width: '100%',
                  }}
                >
                  {onAddCategory && (
                    <Tooltip title="Add child category">
                      <IconButton
                        size="small"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleAddClick(e, null)}
                        // The row is inert but the button is not: re-enable
                        // pointer events AND the normal action color so it
                        // reads as operable, not disabled.
                        sx={{ p: 0.5, pointerEvents: 'auto', color: 'action.active' }}
                      >
                        <AddIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </MenuItem>
            ) : (
              <MenuItem value={ROOT_VALUE}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                  }}
                >
                  <ListItemText>
                    <em>{rootLabel}</em>
                  </ListItemText>
                  {onAddCategory && (
                    <Tooltip title="Add child category">
                      <IconButton
                        size="small"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleAddClick(e, null)}
                        sx={{ ml: 1, p: 0.5 }}
                      >
                        <AddIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </MenuItem>
            ))}
          {!includeRoot && onAddCategory && (
            <MenuItem
              value={ADD_ROOT_VALUE}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => handleAddClick(e, null)}
            >
              <AddIcon fontSize="small" sx={{ mr: 1 }} />
              <ListItemText>New top-level category</ListItemText>
            </MenuItem>
          )}
          {visibleOptions.length === 0 && (includeRoot || !onAddCategory) && (
            <MenuItem disabled>
              <ListItemText>
                <Typography variant="body2" color="text.secondary">
                  No other categories available
                </Typography>
              </ListItemText>
            </MenuItem>
          )}
          {visibleOptions.map((opt) => {
            const inheritedHidden = ancestorHiddenIds.has(opt.id)
            const effectivelyHidden = opt.status === 'hidden' || inheritedHidden
            if (opt.kind === 'collection' && opt.collection) {
              // Home-capable collection leaf (#2098): never has children,
              // so no expand toggle — the type icon keeps visual alignment.
              return (
                <MenuItem
                  key={opt.id}
                  value={encodeCollection(opt.collection.id)}
                  sx={{ pl: 2 + opt.depth * 3 }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flexGrow: 1 }}>
                    <Box
                      sx={{ width: 30, flexShrink: 0, display: 'flex', justifyContent: 'center' }}
                    >
                      <ViewCarouselIcon fontSize="small" color="action" />
                    </Box>
                    <ListItemText>
                      {'└ '}
                      {opt.label}
                      <AccessCue
                        variant="icon"
                        visibility={opt.collection.visibility}
                        hidden={opt.collection.hidden}
                        accessLevel={opt.collection.accessLevel}
                        sx={{ ml: 0.5 }}
                      />
                    </ListItemText>
                  </Box>
                </MenuItem>
              )
            }
            return (
              <MenuItem key={opt.id} value={encodeCategory(opt.id)} sx={{ pl: 2 + opt.depth * 3 }}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flexGrow: 1 }}>
                    {opt.childCount > 0 || opt.leafCount > 0 ? (
                      <IconButton
                        size="small"
                        aria-label={`${isExpanded(opt.id) ? 'Collapse' : 'Expand'} ${opt.label}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation()
                          e.preventDefault()
                          toggleExpanded(opt.id)
                        }}
                        sx={{ mr: 0.5, p: 0.5 }}
                      >
                        {isExpanded(opt.id) ? (
                          <ExpandMoreIcon fontSize="small" />
                        ) : (
                          <ChevronRightIcon fontSize="small" />
                        )}
                      </IconButton>
                    ) : (
                      <Box sx={{ width: 30, flexShrink: 0 }} />
                    )}
                    <ListItemText>
                      {opt.depth > 0 ? '\u2514 ' : ''}
                      <Box
                        component="span"
                        sx={{
                          color: effectivelyHidden ? visColors.inactive : undefined,
                        }}
                      >
                        {opt.label}
                      </Box>
                      <Typography
                        component="span"
                        variant="body2"
                        color="text.secondary"
                        sx={{ ml: 0.5, fontSize: '0.9em' }}
                      >
                        ({formatCategoryItemCounts(opt.childCount, opt.imageCount)})
                      </Typography>
                      <CategoryRestrictionIcons
                        hasProgramRestriction={
                          opt.programIds.length > 0 || opt.inheritedProgramRestriction
                        }
                        inheritedProgramRestriction={opt.inheritedProgramRestriction}
                        hasGroupRestriction={
                          opt.groupIds.length > 0 || opt.inheritedGroupRestriction
                        }
                        inheritedGroupRestriction={opt.inheritedGroupRestriction}
                        hidden={effectivelyHidden}
                      />
                    </ListItemText>
                  </Box>
                  {onToggleVisibility &&
                    (() => {
                      if (inheritedHidden) {
                        return (
                          <Tooltip title="Hidden by parent category">
                            <span role="img" aria-label="Hidden by parent category">
                              <VisibilityOff fontSize="small" sx={{ color: visColors.inactive }} />
                            </span>
                          </Tooltip>
                        )
                      }
                      return (
                        <Tooltip
                          title={
                            opt.status === 'hidden'
                              ? 'Visibility: Show category'
                              : 'Visibility: Hide category'
                          }
                        >
                          <IconButton
                            size="small"
                            aria-label={
                              opt.status === 'hidden'
                                ? 'Visibility: Show category'
                                : 'Visibility: Hide category'
                            }
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation()
                              e.preventDefault()
                              onToggleVisibility(opt.id)
                            }}
                            sx={{ p: 0.5 }}
                          >
                            {opt.status === 'hidden' ? (
                              <VisibilityOff fontSize="small" sx={{ color: visColors.inactive }} />
                            ) : (
                              <Visibility fontSize="small" sx={{ color: visColors.active }} />
                            )}
                          </IconButton>
                        </Tooltip>
                      )
                    })()}
                  {onEditCategory && (
                    <Tooltip title="Edit category">
                      <IconButton
                        size="small"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleEditClick(e, opt)}
                        sx={{ p: 0.5 }}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {onAddCategory && opt.depth + 1 < MAX_DEPTH && (
                    <Tooltip title="Add child category">
                      <IconButton
                        size="small"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleAddClick(e, opt.id, opt.label)}
                        sx={{ ml: 1, p: 0.5 }}
                      >
                        <AddIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {onDeleteCategory && (
                    <Tooltip title="Delete category">
                      <IconButton
                        size="small"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation()
                          e.preventDefault()
                          onDeleteCategory(opt.id)
                        }}
                        sx={{ p: 0.5 }}
                      >
                        <DeleteIcon
                          fontSize="small"
                          sx={{
                            color: effectivelyHidden ? visColors.inactive : 'primary.main',
                          }}
                        />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </MenuItem>
            )
          })}
          {includeCollections && !domainsEnabled && personalHomes.length > 0 && (
            <ListSubheader disableSticky sx={{ lineHeight: '32px' }}>
              Personal
            </ListSubheader>
          )}
          {includeCollections &&
            !domainsEnabled &&
            personalHomes.map((collection) => (
              <MenuItem
                key={`personal-${collection.id}`}
                value={encodeCollection(collection.id)}
                sx={{ pl: 2 }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flexGrow: 1 }}>
                  <Box sx={{ width: 30, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
                    <ViewCarouselIcon fontSize="small" color="action" />
                  </Box>
                  <ListItemText>
                    {collection.name}
                    <AccessCue
                      variant="icon"
                      visibility={collection.visibility}
                      hidden={collection.hidden}
                      accessLevel={collection.accessLevel}
                      sx={{ ml: 0.5 }}
                    />
                  </ListItemText>
                </Box>
              </MenuItem>
            ))}
        </Select>
      </FormControl>

      {onAddCategory && (
        <AddCategoryDialog
          open={addDialogOpen}
          onClose={() => setAddDialogOpen(false)}
          onAdd={handleAddCategory}
          parentLabel={addParentLabel}
          ancestorHidden={addDialogOpen && isCategoryHiddenInTree(categories, addParentId)}
          siblingNames={addSiblingNames}
          programs={programs}
          inheritedProgramIds={addInheritedProgramIds}
          groups={groups}
          inheritedGroupIds={addInheritedGroupIds}
        />
      )}

      {onEditCategory && (
        <EditCategoryDialog
          open={editDialogOpen && editingOpt != null}
          onClose={() => {
            setEditDialogOpen(false)
            setEditingOptId(null)
          }}
          onSave={handleEditSave}
          currentLabel={editingOpt?.label ?? ''}
          siblingNames={editSiblingNames}
          programs={programs}
          currentProgramIds={currentProgramIds}
          inheritedProgramIds={inheritedProgramIds}
          groups={groups}
          currentGroupIds={currentGroupIds}
          inheritedGroupIds={inheritedGroupIds}
          categoryStatus={editingOpt?.status}
          ancestorHidden={editAncestorHidden}
        />
      )}
    </>
  )
}
