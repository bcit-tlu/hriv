import { Fragment, useEffect, useState, useCallback, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Snackbar from '@mui/material/Snackbar'
import FormControl from '@mui/material/FormControl'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Select from '@mui/material/Select'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TablePagination from '@mui/material/TablePagination'
import TableRow from '@mui/material/TableRow'
import TableSortLabel from '@mui/material/TableSortLabel'
import Typography from '@mui/material/Typography'
import type { SelectChangeEvent } from '@mui/material/Select'
import PersonAddIcon from '@mui/icons-material/PersonAdd'
import ViewColumnIcon from '@mui/icons-material/ViewColumn'
import {
  fetchUsers,
  createUser,
  updateUser,
  deleteUser,
  bulkUpdateUserProgram,
  bulkUpdateUserRole,
  bulkUpdateUserActive,
  bulkDeleteUsers,
  addGroupMembersBulk,
  reassignRequiredFromError,
  userMessage,
} from '../api'
import type { ApiUser } from '../api'
import type { Role, Program, Group } from '../types'
import {
  getFilterTerms,
  hasFilterTerms,
  matchesTextFilter,
  removeFilterTerm,
} from '../tableFilterUtils'
import { formatRelativeTime } from '../formatUtils'
import { ROWS_PER_PAGE_OPTIONS, useRowsPerPagePreference } from '../useRowsPerPagePreference'
import { useTableColumnPreferences } from '../useTableColumnPreferences'
import {
  getStoredIntSet,
  getStoredTextFilters,
  loadStoredTableFilters,
  useTableFilterPreferences,
} from '../useTableFilterPreferences'
import AddEditPersonModal from './AddEditPersonModal'
import type { PersonFormData } from './AddEditPersonModal'
import OwnershipTransferPicker, { type OwnershipTransferBlock } from './OwnershipTransferPicker'
import PasswordSetupLinkDialog from './PasswordSetupLinkDialog'
import BulkEditModal from './BulkEditModal'
import BulkGroupModal from './BulkGroupModal'
import ColumnVisibilityDialog, { type ColumnVisibilityOption } from './ColumnVisibilityDialog'
import FilterBar from './FilterBar'
import FilterOptionPanel from './FilterOptionPanel'
import FilterPopoverButton, { filterSurfaceBg } from './FilterPopoverButton'
import FilterTextPanel from './FilterTextPanel'
import UserName from './UserName'

type PeopleStoredFilters = {
  text?: Record<string, unknown>
  roles?: unknown[]
  programs?: unknown[]
  groups?: unknown[]
}

function getStoredRoles(storedFilters: PeopleStoredFilters | null): Set<Role> {
  const roles = storedFilters?.roles
  if (!Array.isArray(roles)) return new Set()
  return new Set(roles.filter((value): value is Role => ROLES.includes(value as Role)))
}

function buildPeopleFilterSnapshot(
  filters: Record<string, string>,
  selectedRoles: Set<Role>,
  selectedPrograms: Set<number>,
  selectedGroups: Set<number>,
) {
  return {
    text: filters,
    roles: [...selectedRoles],
    programs: [...selectedPrograms],
    groups: [...selectedGroups],
  }
}

type SortableColumn =
  'id' | 'name' | 'email' | 'role' | 'active' | 'program' | 'group' | 'last_access' | 'created_at'
type SortDirection = 'asc' | 'desc'
type PeopleTableColumn = SortableColumn | 'sign_in'

const ROLES: Role[] = ['admin', 'instructor', 'staff', 'student']
const PEOPLE_COLUMN_OPTIONS: readonly ColumnVisibilityOption<PeopleTableColumn>[] = [
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Name' },
  { key: 'sign_in', label: 'Sign-in' },
  { key: 'email', label: 'Email' },
  { key: 'role', label: 'Role' },
  { key: 'active', label: 'Status' },
  { key: 'program', label: 'Program' },
  { key: 'group', label: 'Groups' },
  { key: 'last_access', label: 'Last Accessed' },
  { key: 'created_at', label: 'Created' },
]

const PEOPLE_DEFAULT_VISIBLE_COLUMNS: readonly PeopleTableColumn[] = [
  'name',
  'sign_in',
  'email',
  'role',
  'active',
  'program',
  'group',
  'last_access',
]
const PEOPLE_ALL_COLUMNS: readonly PeopleTableColumn[] = PEOPLE_COLUMN_OPTIONS.map(
  (column) => column.key,
)

const PEOPLE_COLUMN_FILTER_KEYS: Partial<Record<PeopleTableColumn, keyof Record<string, string>>> =
  {
    name: 'name',
    email: 'email',
  }

/** Columns that own a FilterBar control — governs the empty-filter fallback
 * even when a control is suppressed (e.g. no program/group options). */
const PEOPLE_FILTERABLE_COLUMNS: ReadonlySet<PeopleTableColumn> = new Set([
  'name',
  'email',
  'role',
  'program',
  'group',
])

type AppliedPeopleFilter =
  | { key: `name:${string}`; label: string; onDelete: () => void }
  | { key: `email:${string}`; label: string; onDelete: () => void }
  | { key: `role:${Role}`; label: string; onDelete: () => void }
  | { key: `program:${number}`; label: string; onDelete: () => void }
  | { key: `group:${number}`; label: string; onDelete: () => void }

interface PeoplePageProps {
  programs: Program[]
  groups: Group[]
  /** Read-only directory view (staff role): hides all mutation affordances —
   *  selection checkboxes, Add/Edit/Delete, and bulk actions. */
  readOnly?: boolean
  initialEditUserId?: number | null
  onEditUserHandled?: () => void
  /** Signed-in user's id; their row's Name cell gets a "You" chip (#1651). */
  currentUserId?: number | null
}

export default function PeoplePage({
  programs,
  groups,
  readOnly = false,
  initialEditUserId,
  onEditUserHandled,
  currentUserId,
}: PeoplePageProps) {
  const [users, setUsers] = useState<ApiUser[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  // Sort state
  const [sortColumn, setSortColumn] = useState<SortableColumn>('name')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')

  // Filter state — text filters for name/email, checkbox sets for role/program/group
  const storedFilters = useMemo(() => loadStoredTableFilters<PeopleStoredFilters>('people'), [])
  // Filter state seeds synchronously from storage.
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    getStoredTextFilters(storedFilters),
  )
  const [selectedRoles, setSelectedRoles] = useState<Set<Role>>(() => getStoredRoles(storedFilters))
  const [selectedPrograms, setSelectedPrograms] = useState<Set<number>>(() =>
    getStoredIntSet(storedFilters, 'programs'),
  )
  const [selectedGroups, setSelectedGroups] = useState<Set<number>>(() =>
    getStoredIntSet(storedFilters, 'groups'),
  )
  const hasActiveFilters =
    Object.values(filters).some((v) => hasFilterTerms(v)) ||
    selectedRoles.size > 0 ||
    selectedPrograms.size > 0 ||
    selectedGroups.size > 0

  const [columnDialogOpen, setColumnDialogOpen] = useState(false)
  const { visibleColumns, setColumnVisible, columnOrder, orderedVisibleColumns, setColumnOrder } =
    useTableColumnPreferences<PeopleTableColumn>({
      tableKey: 'people',
      allColumns: PEOPLE_ALL_COLUMNS,
      defaultVisibleColumns: PEOPLE_DEFAULT_VISIBLE_COLUMNS,
    })
  const visibleColumnCount = useMemo(
    () => PEOPLE_ALL_COLUMNS.filter((column) => visibleColumns[column]).length,
    [visibleColumns],
  )
  // Dialog options follow the persisted column order (#1577) so drag
  // reordering in the chooser matches the rendered table order.
  const orderedColumnOptions = useMemo(() => {
    const byKey = new Map(PEOPLE_COLUMN_OPTIONS.map((option) => [option.key, option]))
    return columnOrder
      .map((key) => byKey.get(key))
      .filter((option): option is ColumnVisibilityOption<PeopleTableColumn> => option != null)
  }, [columnOrder])

  // Pagination state (rows-per-page persists per user via localStorage)
  const [rowsPerPage, setRowsPerPage] = useRowsPerPagePreference('people')
  const [currentPage, setCurrentPage] = useState(0)

  // Modal state
  const [addEditOpen, setAddEditOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<ApiUser | null>(null)
  const [setupUser, setSetupUser] = useState<ApiUser | null>(null)
  const [bulkEditOpen, setBulkEditOpen] = useState(false)
  const [bulkGroupOpen, setBulkGroupOpen] = useState(false)
  const [bulkActiveOpen, setBulkActiveOpen] = useState(false)
  const [bulkActive, setBulkActive] = useState<boolean>(true)
  const [bulkActiveSaving, setBulkActiveSaving] = useState(false)

  // Bulk role dialog
  const [bulkRoleOpen, setBulkRoleOpen] = useState(false)
  const [bulkRole, setBulkRole] = useState<string>('student')

  // Bulk delete confirmation
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)

  // Individual delete confirmation (separate open flag preserves content during exit animation)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<ApiUser | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null)

  // Epic #2091 decision 21: when a delete/demotion/deactivation 409s with
  // `reassign_required`, the dialog stays open with the affected collections
  // and a required transfer-target picker; the retry carries
  // `reassign_to_user_id`. One block per surface.
  const [deleteBlock, setDeleteBlock] = useState<OwnershipTransferBlock | null>(null)
  const [bulkDeleteBlock, setBulkDeleteBlock] = useState<OwnershipTransferBlock | null>(null)
  const [bulkRoleBlock, setBulkRoleBlock] = useState<OwnershipTransferBlock | null>(null)
  const [bulkActiveBlock, setBulkActiveBlock] = useState<OwnershipTransferBlock | null>(null)

  // Success snackbar
  const [successSnack, setSuccessSnack] = useState<string | null>(null)
  const [errorSnack, setErrorSnack] = useState<string | null>(null)

  // Tokens for page-level bulk save handlers so a late-settling request cannot
  // clobber state after the user has dismissed and reopened the dialog.
  const bulkEditSaveTokenRef = useRef(0)
  const bulkGroupSaveTokenRef = useRef(0)
  const bulkRoleSaveTokenRef = useRef(0)
  const bulkActiveSaveTokenRef = useRef(0)

  // Generation token and loading counter for loadData so an older fetch cannot
  // overwrite a newer one and loading state is correct across overlapping calls.
  const loadDataTokenRef = useRef(0)
  const loadDataLoadingCountRef = useRef(0)

  // AbortControllers for in-flight bulk saves; canceled/replaced saves are aborted
  // so they cannot become the final server write.
  const bulkEditSaveAbortRef = useRef<AbortController | null>(null)
  const bulkRoleSaveAbortRef = useRef<AbortController | null>(null)

  const selectedProgramOptions = useMemo(
    () => programs.filter((program) => selectedPrograms.has(program.id)),
    [programs, selectedPrograms],
  )
  // Staff don't have access to GET /api/groups/; when the groups prop is
  // empty, derive the filter options from the group ids/names embedded in
  // the loaded user rows instead.
  const groupFilterOptions = useMemo(() => {
    if (groups.length > 0) {
      return groups.map((g) => ({ id: g.id, name: g.name }))
    }
    const map = new Map<number, string>()
    for (const u of users) {
      u.group_ids.forEach((id, i) => {
        if (!map.has(id)) map.set(id, u.group_names[i] ?? `Group #${id}`)
      })
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [groups, users])
  const selectedGroupOptions = useMemo(
    () => groupFilterOptions.filter((group) => selectedGroups.has(group.id)),
    [groupFilterOptions, selectedGroups],
  )
  const filterSnapshot = useMemo(
    () => buildPeopleFilterSnapshot(filters, selectedRoles, selectedPrograms, selectedGroups),
    [filters, selectedGroups, selectedPrograms, selectedRoles],
  )
  useTableFilterPreferences({
    tableKey: 'people',
    value: filterSnapshot,
  })
  const appliedFilters = useMemo<AppliedPeopleFilter[]>(() => {
    const chips: AppliedPeopleFilter[] = []
    const name = filters['name'] ?? ''
    const email = filters['email'] ?? ''

    for (const term of getFilterTerms(name)) {
      chips.push({
        key: `name:${term}`,
        label: `Name: ${term}`,
        onDelete: () => {
          setFilters((prev) => ({ ...prev, name: removeFilterTerm(prev.name ?? '', term) }))
          setCurrentPage(0)
        },
      })
    }
    for (const term of getFilterTerms(email)) {
      chips.push({
        key: `email:${term}`,
        label: `Email: ${term}`,
        onDelete: () => {
          setFilters((prev) => ({ ...prev, email: removeFilterTerm(prev.email ?? '', term) }))
          setCurrentPage(0)
        },
      })
    }
    for (const role of ROLES.filter((item) => selectedRoles.has(item))) {
      chips.push({
        key: `role:${role}`,
        label: `Role: ${role}`,
        onDelete: () => {
          setSelectedRoles((prev) => {
            const next = new Set(prev)
            next.delete(role)
            return next
          })
          setCurrentPage(0)
        },
      })
    }

    for (const program of selectedProgramOptions) {
      chips.push({
        key: `program:${program.id}`,
        label: `Program: ${program.name}`,
        onDelete: () => {
          setSelectedPrograms((prev) => {
            const next = new Set(prev)
            next.delete(program.id)
            return next
          })
          setCurrentPage(0)
        },
      })
    }

    for (const group of selectedGroupOptions) {
      chips.push({
        key: `group:${group.id}`,
        label: `Group: ${group.name}`,
        onDelete: () => {
          setSelectedGroups((prev) => {
            const next = new Set(prev)
            next.delete(group.id)
            return next
          })
          setCurrentPage(0)
        },
      })
    }

    return chips
  }, [filters, selectedGroupOptions, selectedProgramOptions, selectedRoles])

  const loadData = useCallback(async ({ showLoading = false }: { showLoading?: boolean } = {}) => {
    const token = ++loadDataTokenRef.current
    if (showLoading) {
      loadDataLoadingCountRef.current++
      setLoading(true)
    }
    try {
      const usersData = await fetchUsers()
      if (loadDataTokenRef.current !== token) {
        return
      }
      setUsers(usersData)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      console.error('Failed to load data', err)
      throw err
    } finally {
      if (showLoading) {
        loadDataLoadingCountRef.current--
        if (loadDataLoadingCountRef.current === 0) {
          setLoading(false)
        }
      }
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- standard data-fetch trigger on dependency change; errors are caught below
    loadData({ showLoading: true }).catch((err) => {
      // Abort errors are expected when the component unmounts; loadData already logs other errors.
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
    })
  }, [loadData])

  useEffect(() => {
    if (readOnly) return
    if (initialEditUserId != null && !loading && users.length > 0) {
      const target = users.find((u) => u.id === initialEditUserId)
      if (target) {
        setEditingUser(target) // eslint-disable-line react-hooks/set-state-in-effect -- conditional on async data availability
        setAddEditOpen(true)
      } else {
        console.warn(`User ${initialEditUserId} not found in loaded users`)
      }
      onEditUserHandled?.()
    }
  }, [initialEditUserId, loading, users, onEditUserHandled, readOnly])

  useEffect(() => {
    const validIds = new Set(programs.map((p) => p.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available programs
    setSelectedPrograms((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [programs])

  useEffect(() => {
    const validIds = new Set(groupFilterOptions.map((g) => g.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available groups
    setSelectedGroups((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [groupFilterOptions])

  useEffect(() => {
    const validRoles = new Set(ROLES)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with supported roles
    setSelectedRoles((prev) => {
      const pruned = new Set([...prev].filter((role) => validRoles.has(role)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [])

  // Sort handler
  const handleSort = (column: SortableColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortColumn(column)
      setSortDirection('asc')
    }
  }

  // Filter/sort/paginate logic
  const filteredUsers = useMemo(() => {
    const activeFilters =
      Object.values(filters).some((v) => hasFilterTerms(v)) ||
      selectedRoles.size > 0 ||
      selectedPrograms.size > 0 ||
      selectedGroups.size > 0
    if (!activeFilters) return users
    return users.filter((user) => {
      const match = (field: string, value: string) => {
        const filter = filters[field]
        return matchesTextFilter(value, filter ?? '')
      }
      if (!match('name', user.name)) return false
      if (!match('email', user.email)) return false
      if (selectedRoles.size > 0 && !selectedRoles.has(user.role as Role)) return false
      if (selectedPrograms.size > 0) {
        const userProgramSet = new Set(user.program_ids)
        if (![...selectedPrograms].some((id) => userProgramSet.has(id))) return false
      }
      if (selectedGroups.size > 0) {
        const userGroupSet = new Set(user.group_ids)
        if (![...selectedGroups].some((id) => userGroupSet.has(id))) return false
      }
      return true
    })
  }, [filters, selectedGroups, selectedPrograms, selectedRoles, users])

  const sortedUsers = useMemo(() => {
    const sorted = [...filteredUsers]
    sorted.sort((a, b) => {
      let cmp = 0
      switch (sortColumn) {
        case 'id':
          cmp = a.id - b.id
          break
        case 'name':
          cmp = a.name.localeCompare(b.name)
          break
        case 'email':
          cmp = a.email.localeCompare(b.email)
          break
        case 'role':
          cmp = a.role.localeCompare(b.role)
          break
        case 'active':
          cmp = Number(a.active) - Number(b.active)
          break
        case 'program':
          cmp = a.program_names.join(', ').localeCompare(b.program_names.join(', '))
          break
        case 'group':
          cmp = a.group_names.join(', ').localeCompare(b.group_names.join(', '))
          break
        case 'last_access':
          cmp = (a.last_access ?? '').localeCompare(b.last_access ?? '')
          break
        case 'created_at':
          cmp = a.created_at.localeCompare(b.created_at)
          break
      }
      return sortDirection === 'asc' ? cmp : -cmp
    })
    return sorted
  }, [filteredUsers, sortColumn, sortDirection])

  // Auto-correct currentPage when dataset shrinks
  const maxPage = Math.max(0, Math.ceil(sortedUsers.length / rowsPerPage) - 1)
  if (currentPage > maxPage) {
    setCurrentPage(maxPage)
  }

  const handleFilterChange = (column: string, value: string) => {
    setFilters((prev) => ({ ...prev, [column]: value }))
    setCurrentPage(0)
  }

  const handleClearFilters = () => {
    setFilters({})
    setSelectedRoles(new Set())
    setSelectedPrograms(new Set())
    setSelectedGroups(new Set())
    setCurrentPage(0)
  }

  const handleColumnVisibilityToggle = useCallback(
    (column: PeopleTableColumn) => {
      const nextVisible = !visibleColumns[column]
      setColumnVisible(column, nextVisible)
      if (!nextVisible) {
        setCurrentPage(0)
        if (column === 'program') {
          setSelectedPrograms(new Set())
        } else if (column === 'group') {
          setSelectedGroups(new Set())
        } else if (column === 'role') {
          setSelectedRoles(new Set())
        } else {
          const filterKey = PEOPLE_COLUMN_FILTER_KEYS[column]
          if (filterKey) {
            setFilters((prev) => {
              if (!prev[filterKey]) return prev
              const next = { ...prev }
              delete next[filterKey]
              return next
            })
          }
        }
      }
    },
    [setColumnVisible, visibleColumns],
  )

  const pageUsers = useMemo(
    () => sortedUsers.slice(currentPage * rowsPerPage, currentPage * rowsPerPage + rowsPerPage),
    [sortedUsers, currentPage, rowsPerPage],
  )

  const selectedInView = useMemo(
    () => pageUsers.filter((u) => selected.has(u.id)).length,
    [pageUsers, selected],
  )

  // Selection handlers — scoped to current page
  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelected((prev) => {
        const next = new Set(prev)
        pageUsers.forEach((u) => next.add(u.id))
        return next
      })
    } else {
      setSelected((prev) => {
        const next = new Set(prev)
        pageUsers.forEach((u) => next.delete(u.id))
        return next
      })
    }
  }

  const handleSelectOne = (userId: number, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) {
        next.add(userId)
      } else {
        next.delete(userId)
      }
      return next
    })
  }

  // Add/Edit person handlers
  const handleOpenAdd = () => {
    setEditingUser(null)
    setAddEditOpen(true)
  }

  const handleRowClick = (user: ApiUser) => {
    if (readOnly) return
    setEditingUser(user)
    setAddEditOpen(true)
  }

  const handleSavePerson = async (data: PersonFormData) => {
    if (editingUser) {
      const updated = await updateUser(editingUser.id, data)
      if (data.password === null) {
        setUsers((prev) => prev.map((person) => (person.id === updated.id ? updated : person)))
        setSetupUser(updated)
      }
    } else {
      const created = await createUser({
        name: data.name,
        email: data.email,
        role: data.role,
        active: data.active,
        ...(typeof data.password === 'string' ? { password: data.password } : {}),
        program_ids: data.program_ids,
      })
      setUsers((prev) => [...prev, created])
      if (data.password === undefined) setSetupUser(created)
    }
    setAddEditOpen(false)
    setEditingUser(null)
    setSuccessSnack(editingUser ? 'Person updated.' : 'Person added.')
    try {
      await loadData()
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorSnack(userMessage(err, 'Failed to refresh people list. Please try again.'))
      }
    }
  }

  // Bulk edit program handler
  const handleBulkSave = async (programIds: number[]) => {
    const token = ++bulkEditSaveTokenRef.current
    const abortController = new AbortController()
    bulkEditSaveAbortRef.current = abortController
    try {
      await bulkUpdateUserProgram(
        {
          user_ids: Array.from(selected),
          program_ids: programIds,
        },
        { signal: abortController.signal },
      )
      if (bulkEditSaveTokenRef.current !== token) {
        return
      }
      await loadData()
      if (bulkEditSaveTokenRef.current !== token) {
        return
      }
      setBulkEditOpen(false)
      setSelected(new Set())
      setSuccessSnack('Programs updated.')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      console.error('Failed to bulk update', err)
      if (bulkEditSaveTokenRef.current === token) {
        setErrorSnack(userMessage(err, 'Failed to update programs. Please try again.'))
      }
    } finally {
      if (bulkEditSaveAbortRef.current === abortController) {
        bulkEditSaveAbortRef.current = null
      }
    }
  }

  // Bulk add-to-group handler. Resolves with the group ids that failed so the
  // modal can prune succeeded groups from the selection for retry.
  const handleBulkGroupSave = async (groupIds: number[]): Promise<number[]> => {
    const token = ++bulkGroupSaveTokenRef.current
    try {
      const results = await Promise.allSettled(
        groupIds.map((groupId) => addGroupMembersBulk(groupId, Array.from(selected))),
      )
      const failedGroupIds = groupIds.filter((_, i) => results[i]?.status === 'rejected')

      if (bulkGroupSaveTokenRef.current !== token) {
        return []
      }
      await loadData()
      if (bulkGroupSaveTokenRef.current !== token) {
        return []
      }

      if (failedGroupIds.length > 0) {
        const distinctReasons = [
          ...new Set(
            results
              .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
              .map((failure) =>
                userMessage(
                  failure.reason,
                  'Failed to add selected people to groups. Please try again.',
                ),
              ),
          ),
        ]
        const MAX_REASONS_SHOWN = 3
        const shownReasons = distinctReasons.slice(0, MAX_REASONS_SHOWN)
        const hiddenCount = distinctReasons.length - shownReasons.length
        const reasonsText =
          shownReasons.join(' • ') +
          (hiddenCount > 0
            ? ` (and ${hiddenCount} more distinct ${hiddenCount === 1 ? 'error' : 'errors'})`
            : '')
        const succeededCount = groupIds.length - failedGroupIds.length
        const groupWord = groupIds.length === 1 ? 'group' : 'groups'
        const selectionWord = `${selected.size} ${selected.size === 1 ? 'person' : 'people'}`
        const successPrefix =
          succeededCount > 0
            ? `Added to ${succeededCount} ${succeededCount === 1 ? 'group' : 'groups'}, but failed`
            : 'Failed'
        if (bulkGroupSaveTokenRef.current === token) {
          setErrorSnack(
            `${successPrefix} to add ${selectionWord} to ${failedGroupIds.length} of ${groupIds.length} ${groupWord}. ${reasonsText}`,
          )
        }
        return failedGroupIds
      }

      if (bulkGroupSaveTokenRef.current === token) {
        setBulkGroupOpen(false)
        setSelected(new Set())
        setErrorSnack(null)
        setSuccessSnack('Added to group(s).')
      }
      return []
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return []
      }
      console.error('Failed to bulk add to groups', err)
      if (bulkGroupSaveTokenRef.current !== token) {
        return []
      }
      setErrorSnack(userMessage(err, 'Failed to refresh people list. Please try again.'))
      throw err
    }
  }

  // Bulk role update handler
  const handleBulkRoleSave = async () => {
    const token = ++bulkRoleSaveTokenRef.current
    const abortController = new AbortController()
    bulkRoleSaveAbortRef.current = abortController
    try {
      await bulkUpdateUserRole(
        {
          user_ids: Array.from(selected),
          role: bulkRole,
          ...(bulkRoleBlock?.target != null
            ? { reassign_to_user_id: bulkRoleBlock.target.id }
            : {}),
        },
        { signal: abortController.signal },
      )
      if (bulkRoleSaveTokenRef.current !== token) {
        return
      }
      await loadData()
      if (bulkRoleSaveTokenRef.current !== token) {
        return
      }
      setBulkRoleOpen(false)
      setBulkRole('student')
      setBulkRoleBlock(null)
      setSelected(new Set())
      setSuccessSnack('Roles updated.')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      console.error('Failed to bulk update role', err)
      if (bulkRoleSaveTokenRef.current === token) {
        const blocked = reassignRequiredFromError(err)
        if (blocked) {
          // The dialog stays open with the transfer picker; no snackbar.
          setBulkRoleBlock({ collections: blocked, target: null })
        } else {
          setErrorSnack(userMessage(err, 'Failed to update roles. Please try again.'))
        }
      }
    } finally {
      if (bulkRoleSaveAbortRef.current === abortController) {
        bulkRoleSaveAbortRef.current = null
      }
    }
  }

  // Bulk active update handler
  const handleBulkActiveSave = async () => {
    if (bulkActiveSaving) return
    const token = ++bulkActiveSaveTokenRef.current
    setBulkActiveSaving(true)
    try {
      await bulkUpdateUserActive({
        user_ids: Array.from(selected),
        active: bulkActive,
        ...(bulkActiveBlock?.target != null
          ? { reassign_to_user_id: bulkActiveBlock.target.id }
          : {}),
      })
      if (bulkActiveSaveTokenRef.current !== token) {
        return
      }
      await loadData()
      if (bulkActiveSaveTokenRef.current !== token) {
        return
      }
      setBulkActiveOpen(false)
      setBulkActiveBlock(null)
      setSelected(new Set())
      setSuccessSnack(`Users marked ${bulkActive ? 'active' : 'inactive'}.`)
    } catch (err) {
      console.error('Failed to bulk update active status', err)
      if (bulkActiveSaveTokenRef.current === token) {
        const blocked = reassignRequiredFromError(err)
        if (blocked) {
          // The dialog stays open with the transfer picker; no snackbar.
          setBulkActiveBlock({ collections: blocked, target: null })
        } else {
          setErrorSnack(userMessage(err, 'Failed to update status. Please try again.'))
        }
      }
    } finally {
      if (bulkActiveSaveTokenRef.current === token) {
        setBulkActiveSaving(false)
      }
    }
  }

  // Bulk delete handler
  const handleBulkDelete = async () => {
    setBulkDeleting(true)
    setBulkDeleteError(null)
    try {
      await bulkDeleteUsers({
        user_ids: Array.from(selected),
        ...(bulkDeleteBlock?.target != null
          ? { reassign_to_user_id: bulkDeleteBlock.target.id }
          : {}),
      })
      setBulkDeleteOpen(false)
      setBulkDeleteBlock(null)
      setSelected(new Set())
      try {
        await loadData()
      } catch (refreshErr) {
        if (!(refreshErr instanceof DOMException && refreshErr.name === 'AbortError')) {
          console.error('Failed to refresh people list after bulk delete', refreshErr)
          setErrorSnack(userMessage(refreshErr, 'Failed to refresh people list. Please try again.'))
        }
      }
    } catch (err) {
      console.error('Failed to bulk delete', err)
      const blocked = reassignRequiredFromError(err)
      if (blocked) {
        // The dialog stays open with the transfer picker; no generic error.
        setBulkDeleteBlock({ collections: blocked, target: null })
      } else {
        setBulkDeleteError(userMessage(err, 'Failed to delete. Please try again.'))
      }
    } finally {
      setBulkDeleting(false)
    }
  }

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
        <CircularProgress />
      </Box>
    )
  }

  // Per-column render maps (#1577): the FilterBar controls, table headers,
  // and row cells are rendered in the user's persisted column order via
  // `orderedVisibleColumns` — visibility filtering happens there, so the
  // map entries themselves render unconditionally.
  const sortableHeaderCell = (column: SortableColumn, label: string) => (
    <TableCell sortDirection={sortColumn === column ? sortDirection : false}>
      <TableSortLabel
        active={sortColumn === column}
        direction={sortColumn === column ? sortDirection : 'asc'}
        onClick={() => handleSort(column)}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  )

  const columnHeaderCells: Record<PeopleTableColumn, ReactNode> = {
    id: sortableHeaderCell('id', 'ID'),
    name: sortableHeaderCell('name', 'Name'),
    sign_in: <TableCell>Sign-in</TableCell>,
    email: sortableHeaderCell('email', 'Email'),
    role: sortableHeaderCell('role', 'Role'),
    active: sortableHeaderCell('active', 'Status'),
    program: sortableHeaderCell('program', 'Program'),
    group: sortableHeaderCell('group', 'Groups'),
    last_access: sortableHeaderCell('last_access', 'Last Accessed'),
    created_at: sortableHeaderCell('created_at', 'Created'),
  }

  const columnFilterControls: Partial<Record<PeopleTableColumn, ReactNode>> = {
    name: (
      <FilterPopoverButton
        label="Name"
        activeCount={getFilterTerms(filters['name'] ?? '').length}
        panelWidth={260}
      >
        <FilterTextPanel
          value={filters['name'] ?? ''}
          onChange={(value) => handleFilterChange('name', value)}
          placeholder="Search name"
          ariaLabel="Name"
          helperText="Separate terms with commas"
          width={260}
        />
      </FilterPopoverButton>
    ),
    email: (
      <FilterPopoverButton
        label="Email"
        activeCount={getFilterTerms(filters['email'] ?? '').length}
        panelWidth={280}
      >
        <FilterTextPanel
          value={filters['email'] ?? ''}
          onChange={(value) => handleFilterChange('email', value)}
          placeholder="Search email"
          ariaLabel="Email"
          helperText="Separate terms with commas"
          width={280}
        />
      </FilterPopoverButton>
    ),
    role: (
      <FilterPopoverButton label="Role" activeCount={selectedRoles.size} panelWidth={180}>
        <FilterOptionPanel
          options={ROLES.map((role) => ({ value: role, label: role }))}
          selectedValues={ROLES.filter((role) => selectedRoles.has(role))}
          onChange={(values) => {
            setSelectedRoles(new Set(values as Role[]))
            setCurrentPage(0)
          }}
        />
      </FilterPopoverButton>
    ),
    // The program/group popovers hide entirely when there are no options —
    // preserve that by omitting the entry instead of rendering an empty one.
    ...(programs.length > 0
      ? {
          program: (
            <FilterPopoverButton
              label="Program"
              activeCount={selectedProgramOptions.length}
              panelWidth={280}
            >
              <FilterOptionPanel
                options={programs.map((program) => ({
                  value: String(program.id),
                  label: program.name,
                }))}
                selectedValues={selectedProgramOptions.map((program) => String(program.id))}
                onChange={(values) => {
                  setSelectedPrograms(new Set(values.map((value) => Number(value))))
                  setCurrentPage(0)
                }}
              />
            </FilterPopoverButton>
          ),
        }
      : {}),
    ...(groupFilterOptions.length > 0
      ? {
          group: (
            <FilterPopoverButton
              label="Group"
              activeCount={selectedGroupOptions.length}
              panelWidth={280}
            >
              <FilterOptionPanel
                options={groupFilterOptions.map((group) => ({
                  value: String(group.id),
                  label: group.name,
                }))}
                selectedValues={selectedGroupOptions.map((group) => String(group.id))}
                onChange={(values) => {
                  setSelectedGroups(new Set(values.map((value) => Number(value))))
                  setCurrentPage(0)
                }}
              />
            </FilterPopoverButton>
          ),
        }
      : {}),
  }

  return (
    <Box
      sx={{ '& button[aria-haspopup="menu"] .MuiTypography-caption': { color: 'text.primary' } }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 3,
          flexWrap: 'wrap',
          gap: 1,
          // Buttons are size="small" (30.75px) — keep the row at the
          // historical 36.5px so the FilterBar position doesn't shift.
          minHeight: 36.5,
        }}
      >
        <Typography variant="h5">People</Typography>
        <Box sx={{ display: 'flex', gap: 2, flexShrink: 0, alignItems: 'center' }}>
          {!readOnly && selected.size > 0 && (
            <>
              <Button
                variant="contained"
                color="secondary"
                size="small"
                onClick={() => setBulkEditOpen(true)}
              >
                Bulk Programs ({selected.size})
              </Button>
              <Button
                variant="contained"
                color="secondary"
                size="small"
                onClick={() => setBulkGroupOpen(true)}
              >
                Bulk Groups ({selected.size})
              </Button>
              <Button
                variant="contained"
                color="secondary"
                size="small"
                onClick={() => setBulkActiveOpen(true)}
              >
                Bulk Status ({selected.size})
              </Button>
              <Button
                variant="contained"
                color="secondary"
                size="small"
                onClick={() => setBulkRoleOpen(true)}
              >
                Bulk Role ({selected.size})
              </Button>
              <Button
                variant="contained"
                color="error"
                size="small"
                onClick={() => setBulkDeleteOpen(true)}
              >
                Delete ({selected.size})
              </Button>
            </>
          )}
          {!readOnly && (
            <Button
              variant="contained"
              size="small"
              startIcon={<PersonAddIcon />}
              onClick={handleOpenAdd}
            >
              Add Person
            </Button>
          )}
        </Box>
      </Box>

      <FilterBar
        clearAction={
          hasActiveFilters ? (
            <Button
              size="small"
              color="secondary"
              onClick={handleClearFilters}
              sx={{
                minWidth: 0,
                px: 0,
                fontWeight: 600,
                textTransform: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              Clear all
            </Button>
          ) : undefined
        }
        summary={
          hasActiveFilters ? (
            <>
              {appliedFilters.map((filter) => (
                <Chip
                  key={filter.key}
                  label={filter.label}
                  size="small"
                  onDelete={filter.onDelete}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
            </>
          ) : undefined
        }
        summaryActions={
          hasActiveFilters ? (
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {`${sortedUsers.length} of ${users.length} ${users.length === 1 ? 'person' : 'people'}`}
            </Typography>
          ) : undefined
        }
        actions={
          <>
            <Button
              size="small"
              startIcon={<ViewColumnIcon fontSize="small" />}
              aria-label="Choose columns"
              onClick={() => setColumnDialogOpen(true)}
            >
              Choose columns
            </Button>
          </>
        }
      >
        {orderedVisibleColumns.map(
          (column) =>
            columnFilterControls[column] != null && (
              <Fragment key={column}>{columnFilterControls[column]}</Fragment>
            ),
        )}
        {!orderedVisibleColumns.some((column) => PEOPLE_FILTERABLE_COLUMNS.has(column)) && (
          <Typography variant="body2" color="text.secondary">
            Choose a visible filterable column to add controls here.
          </Typography>
        )}
      </FilterBar>

      {users.length === 0 ? (
        <Typography variant="body1" color="text.secondary">
          No people found.
        </Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined" sx={{ bgcolor: 'background.paper' }}>
          <Table size="small">
            <TableHead
              sx={{ '& .MuiTableCell-head': { bgcolor: (theme) => filterSurfaceBg(theme) } }}
            >
              <TableRow>
                {!readOnly && (
                  <TableCell padding="checkbox">
                    <Checkbox
                      indeterminate={selectedInView > 0 && selectedInView < pageUsers.length}
                      checked={pageUsers.length > 0 && selectedInView === pageUsers.length}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                      slotProps={{ input: { 'aria-label': 'Select all people' } }}
                    />
                  </TableCell>
                )}
                {orderedVisibleColumns.map((column) => (
                  <Fragment key={column}>{columnHeaderCells[column]}</Fragment>
                ))}
                {!readOnly && <TableCell align="right">Actions</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {pageUsers.map((user) => {
                // Per-column cells keyed like `columnHeaderCells` (#1577);
                // rendered below in the user's persisted column order.
                const bodyCells: Record<PeopleTableColumn, ReactNode> = {
                  id: <TableCell>{user.id}</TableCell>,
                  name: (
                    <TableCell>
                      <Box
                        component="span"
                        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
                      >
                        <UserName name={user.name} role={user.role} />
                        {currentUserId != null && user.id === currentUserId && (
                          <Chip size="small" label="You" data-testid="people-you-chip" />
                        )}
                      </Box>
                    </TableCell>
                  ),
                  sign_in: (
                    <TableCell>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                        <Chip
                          size="small"
                          variant="outlined"
                          label={
                            user.oidc_linked
                              ? 'SSO'
                              : user.has_local_password
                                ? 'Local'
                                : 'Invite pending'
                          }
                        />
                        {user.must_change_password && (
                          <Chip size="small" variant="outlined" label="Must change password" />
                        )}
                      </Box>
                    </TableCell>
                  ),
                  email: <TableCell>{user.email}</TableCell>,
                  role: <TableCell>{user.role}</TableCell>,
                  active: (
                    <TableCell>
                      <Chip
                        label={user.active ? 'Active' : 'Inactive'}
                        color={user.active ? 'success' : 'default'}
                        size="small"
                      />
                    </TableCell>
                  ),
                  program: (
                    <TableCell>
                      {user.program_names.length > 0 ? (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                          {user.program_names.map((name) => (
                            <Chip
                              key={name}
                              data-testid="program-chip"
                              label={name}
                              size="small"
                              color="primary"
                            />
                          ))}
                        </Box>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                  group: (
                    <TableCell>
                      {user.group_names.length > 0 ? (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                          {user.group_names.map((name) => (
                            <Chip
                              key={name}
                              data-testid="group-chip"
                              label={name}
                              size="small"
                              color="secondary"
                            />
                          ))}
                        </Box>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                  last_access: (
                    <TableCell>
                      {user.last_access ? (
                        <span title={new Date(user.last_access).toLocaleString()}>
                          {formatRelativeTime(user.last_access)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                  created_at: (
                    <TableCell>
                      <span title={new Date(user.created_at).toLocaleString()}>
                        {formatRelativeTime(user.created_at)}
                      </span>
                    </TableCell>
                  ),
                }
                return (
                  <TableRow
                    key={user.id}
                    hover
                    selected={!readOnly && selected.has(user.id)}
                    sx={readOnly ? undefined : { cursor: 'pointer' }}
                    onClick={() => handleRowClick(user)}
                  >
                    {!readOnly && (
                      <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selected.has(user.id)}
                          onChange={(e) => handleSelectOne(user.id, e.target.checked)}
                          slotProps={{ input: { 'aria-label': `Select ${user.name}` } }}
                        />
                      </TableCell>
                    )}
                    {orderedVisibleColumns.map((column) => (
                      <Fragment key={column}>{bodyCells[column]}</Fragment>
                    ))}
                    {!readOnly && (
                      <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                        <Button
                          size="small"
                          color="error"
                          onClick={() => {
                            setDeleteConfirmUser(user)
                            setDeleteConfirmOpen(true)
                          }}
                        >
                          Delete
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                )
              })}
              {pageUsers.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={visibleColumnCount + (readOnly ? 0 : 2)}
                    align="center"
                    sx={{ py: 6 }}
                  >
                    <Typography variant="body2" color="text.secondary">
                      No people match the selected filters.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <TablePagination
            rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
            component="div"
            count={sortedUsers.length}
            rowsPerPage={rowsPerPage}
            page={currentPage}
            onPageChange={(_, newPage) => setCurrentPage(newPage)}
            onRowsPerPageChange={(e) => {
              setRowsPerPage(parseInt(e.target.value, 10))
              setCurrentPage(0)
            }}
          />
        </TableContainer>
      )}

      <ColumnVisibilityDialog
        open={columnDialogOpen}
        title="Choose people table columns"
        columns={orderedColumnOptions}
        visibleColumns={visibleColumns}
        onClose={() => setColumnDialogOpen(false)}
        onToggleColumn={handleColumnVisibilityToggle}
        onReorderColumns={setColumnOrder}
      />

      {/* Modals */}
      <AddEditPersonModal
        open={addEditOpen}
        onClose={() => {
          setAddEditOpen(false)
          setEditingUser(null)
        }}
        onSave={handleSavePerson}
        programs={programs}
        user={editingUser}
        selfProfile={editingUser?.id === currentUserId}
        onSetupLink={
          editingUser && !readOnly && editingUser.id !== currentUserId
            ? () => {
                setSetupUser(editingUser)
                setAddEditOpen(false)
                setEditingUser(null)
              }
            : undefined
        }
      />
      {setupUser && <PasswordSetupLinkDialog user={setupUser} onClose={() => setSetupUser(null)} />}

      <BulkEditModal
        open={bulkEditOpen}
        onClose={() => {
          bulkEditSaveTokenRef.current++
          bulkEditSaveAbortRef.current?.abort()
          setBulkEditOpen(false)
        }}
        onSave={handleBulkSave}
        programs={programs}
        selectedCount={selected.size}
      />

      <BulkGroupModal
        open={bulkGroupOpen}
        onClose={() => {
          bulkGroupSaveTokenRef.current++
          setBulkGroupOpen(false)
          setErrorSnack(null)
        }}
        onSave={handleBulkGroupSave}
        groups={groups}
        selectedCount={selected.size}
      />

      {/* Bulk Status Update Dialog */}
      <Dialog
        open={bulkActiveOpen}
        onClose={(_, reason) => {
          if (bulkActiveSaving && (reason === 'backdropClick' || reason === 'escapeKeyDown')) {
            return
          }
          if (bulkActiveSaving) {
            return
          }
          bulkActiveSaveTokenRef.current++
          setBulkActiveOpen(false)
          setBulkActiveBlock(null)
        }}
        disableEscapeKeyDown={bulkActiveSaving}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Bulk Update Status</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Change account status for {selected.size} selected{' '}
            {selected.size === 1 ? 'person' : 'people'}.
          </Typography>
          <FormControl fullWidth>
            <Select
              value={bulkActive ? 'active' : 'inactive'}
              disabled={bulkActiveSaving}
              onChange={(e: SelectChangeEvent) => {
                setBulkActive(e.target.value === 'active')
                // The conflict referred to the previously submitted status —
                // let the server re-evaluate the revised request.
                setBulkActiveBlock(null)
              }}
            >
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="inactive">Inactive</MenuItem>
            </Select>
          </FormControl>
          {bulkActiveBlock && (
            <OwnershipTransferPicker
              collections={bulkActiveBlock.collections}
              excludeUserIds={Array.from(selected)}
              value={bulkActiveBlock.target}
              onChange={(u) => setBulkActiveBlock((prev) => (prev ? { ...prev, target: u } : prev))}
              disabled={bulkActiveSaving}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button
            size="small"
            disabled={bulkActiveSaving}
            onClick={() => {
              if (bulkActiveSaving) {
                return
              }
              bulkActiveSaveTokenRef.current++
              setBulkActiveOpen(false)
              setBulkActiveBlock(null)
            }}
          >
            Cancel
          </Button>
          <Button
            size="small"
            onClick={handleBulkActiveSave}
            variant="contained"
            disabled={
              bulkActiveSaving || (bulkActiveBlock != null && bulkActiveBlock.target == null)
            }
          >
            {bulkActiveSaving ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Bulk Role Update Dialog */}
      <Dialog
        open={bulkRoleOpen}
        onClose={() => {
          bulkRoleSaveTokenRef.current++
          bulkRoleSaveAbortRef.current?.abort()
          setBulkRoleOpen(false)
          setBulkRoleBlock(null)
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Bulk Update Role</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Change the role of {selected.size} selected {selected.size === 1 ? 'person' : 'people'}.
          </Typography>
          <FormControl fullWidth>
            <Select
              value={bulkRole}
              onChange={(e: SelectChangeEvent) => {
                setBulkRole(e.target.value)
                // The conflict referred to the previously submitted role —
                // let the server re-evaluate the revised request.
                setBulkRoleBlock(null)
              }}
            >
              {ROLES.map((r) => (
                <MenuItem key={r} value={r}>
                  {r}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {bulkRoleBlock && (
            <OwnershipTransferPicker
              collections={bulkRoleBlock.collections}
              excludeUserIds={Array.from(selected)}
              value={bulkRoleBlock.target}
              onChange={(u) => setBulkRoleBlock((prev) => (prev ? { ...prev, target: u } : prev))}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button
            size="small"
            onClick={() => {
              bulkRoleSaveTokenRef.current++
              bulkRoleSaveAbortRef.current?.abort()
              setBulkRoleOpen(false)
              setBulkRoleBlock(null)
            }}
          >
            Cancel
          </Button>
          <Button
            size="small"
            onClick={handleBulkRoleSave}
            variant="contained"
            disabled={bulkRoleBlock != null && bulkRoleBlock.target == null}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <Dialog
        open={bulkDeleteOpen}
        onClose={() => {
          if (!bulkDeleting) {
            setBulkDeleteOpen(false)
            setBulkDeleteError(null)
            setBulkDeleteBlock(null)
          }
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Delete Users</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {bulkDeleteError && (
            <Alert severity="error" onClose={() => setBulkDeleteError(null)}>
              {bulkDeleteError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            You are about to delete <strong>{selected.size}</strong>{' '}
            {selected.size === 1 ? 'user' : 'users'}.
          </Typography>
          {bulkDeleteBlock && (
            <OwnershipTransferPicker
              collections={bulkDeleteBlock.collections}
              excludeUserIds={Array.from(selected)}
              value={bulkDeleteBlock.target}
              onChange={(u) => setBulkDeleteBlock((prev) => (prev ? { ...prev, target: u } : prev))}
              disabled={bulkDeleting}
            />
          )}
          <Divider />
          <Box>
            <Button
              color="error"
              variant="contained"
              onClick={handleBulkDelete}
              disabled={bulkDeleting || (bulkDeleteBlock != null && bulkDeleteBlock.target == null)}
              startIcon={bulkDeleting ? <CircularProgress size={16} color="inherit" /> : undefined}
              fullWidth
            >
              Delete {selected.size} {selected.size === 1 ? 'User' : 'Users'}
            </Button>
            <Typography
              variant="caption"
              color="error"
              sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
            >
              This action cannot be undone.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button
            size="small"
            onClick={() => {
              setBulkDeleteOpen(false)
              setBulkDeleteError(null)
              setBulkDeleteBlock(null)
            }}
            disabled={bulkDeleting}
          >
            Cancel
          </Button>
        </DialogActions>
      </Dialog>

      {/* Individual Delete Confirmation Dialog */}
      <Dialog
        open={deleteConfirmOpen}
        onClose={() => {
          if (!deleting) {
            setDeleteConfirmOpen(false)
            setDeleteError(null)
            setDeleteBlock(null)
          }
        }}
        TransitionProps={{
          onExited: () => {
            setDeleteConfirmUser(null)
            setDeleteError(null)
            setDeleteBlock(null)
          },
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Delete Person</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {deleteError && (
            <Alert severity="error" onClose={() => setDeleteError(null)}>
              {deleteError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Are you sure you want to delete{' '}
            <strong>{deleteConfirmUser?.name || deleteConfirmUser?.email}</strong>?
          </Typography>
          {deleteBlock && (
            <OwnershipTransferPicker
              collections={deleteBlock.collections}
              excludeUserIds={deleteConfirmUser ? [deleteConfirmUser.id] : []}
              value={deleteBlock.target}
              onChange={(u) => setDeleteBlock((prev) => (prev ? { ...prev, target: u } : prev))}
              disabled={deleting}
            />
          )}
          <Divider />
          <Box>
            <Button
              color="error"
              variant="contained"
              onClick={async () => {
                if (deleteConfirmUser) {
                  setDeleting(true)
                  setDeleteError(null)
                  try {
                    await deleteUser(deleteConfirmUser.id, deleteBlock?.target?.id)
                    setSelected((prev) => {
                      const next = new Set(prev)
                      next.delete(deleteConfirmUser.id)
                      return next
                    })
                    setDeleteConfirmOpen(false)
                    setDeleteBlock(null)
                    try {
                      await loadData()
                    } catch (refreshErr) {
                      if (!(
                        refreshErr instanceof DOMException && refreshErr.name === 'AbortError'
                      )) {
                        console.error('Failed to refresh people list after delete', refreshErr)
                        setErrorSnack(
                          userMessage(
                            refreshErr,
                            'Failed to refresh people list. Please try again.',
                          ),
                        )
                      }
                    }
                  } catch (err) {
                    console.error('Failed to delete person', err)
                    const blocked = reassignRequiredFromError(err)
                    if (blocked) {
                      // The dialog stays open with the transfer picker.
                      setDeleteBlock({ collections: blocked, target: null })
                    } else {
                      setDeleteError(userMessage(err, 'Failed to delete. Please try again.'))
                    }
                  } finally {
                    setDeleting(false)
                  }
                }
              }}
              disabled={deleting || (deleteBlock != null && deleteBlock.target == null)}
              startIcon={deleting ? <CircularProgress size={16} color="inherit" /> : undefined}
              fullWidth
            >
              Delete
            </Button>
            <Typography
              variant="caption"
              color="error"
              sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
            >
              This action cannot be undone.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button
            size="small"
            onClick={() => {
              setDeleteConfirmOpen(false)
              setDeleteError(null)
              setDeleteBlock(null)
            }}
            disabled={deleting}
          >
            Cancel
          </Button>
        </DialogActions>
      </Dialog>

      {/* Success snackbar */}
      <Snackbar
        open={successSnack !== null}
        autoHideDuration={4000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setSuccessSnack(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="success" onClose={() => setSuccessSnack(null)} variant="filled">
          {successSnack}
        </Alert>
      </Snackbar>

      <Snackbar
        open={errorSnack !== null}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setErrorSnack(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="error" onClose={() => setErrorSnack(null)} variant="filled">
          {errorSnack}
        </Alert>
      </Snackbar>
    </Box>
  )
}
