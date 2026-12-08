import { Fragment, useMemo, useState, type ReactNode } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import TableRows from '@mui/icons-material/TableRows'
import ViewColumn from '@mui/icons-material/ViewColumn'
import ViewModule from '@mui/icons-material/ViewModule'
import { boardOwners, boardOwnersText, markerOnBoard, ownsBoard } from '../boardUtils'
import { graphToggleSx } from '../collectionsGraph/toggleStyles'
import { formatRelativeTime } from '../formatUtils'
import type {
  ApiBoardSummary,
  ApiMarker,
  BoardVisibility,
  Group,
  Program,
  Role,
  User,
} from '../types'
import { ROWS_PER_PAGE_OPTIONS, useRowsPerPagePreference } from '../useRowsPerPagePreference'
import { useTableColumnPreferences } from '../useTableColumnPreferences'
import BoardCard from './BoardCard'
import { ACCESS_LEVEL_LABELS, deriveAccessLevel, type AccessLevel } from '../accessLevel'
import AccessCue from './AccessCue'
import ColumnVisibilityDialog, { type ColumnVisibilityOption } from './ColumnVisibilityDialog'
import FilterBar from './FilterBar'
import FilterOptionPanel from './FilterOptionPanel'
import FilterPopoverButton, { filterSurfaceBg } from './FilterPopoverButton'
import FilterTextPanel from './FilterTextPanel'
import { OwnerNames } from './UserName'

type BoardColumn =
  | 'name'
  | 'markers'
  | 'scope'
  | 'owners'
  | 'type'
  | 'description'
  | 'programs'
  | 'groups'
  | 'created'
  | 'updated'
type Show = 'shared' | 'instructor'

const BOARD_COLUMN_OPTIONS: readonly ColumnVisibilityOption<BoardColumn>[] = [
  { key: 'name', label: 'Name' },
  { key: 'markers', label: 'Markers' },
  { key: 'scope', label: 'Scope' },
  { key: 'owners', label: 'Owners' },
  { key: 'type', label: 'Type' },
  { key: 'description', label: 'Description' },
  { key: 'programs', label: 'Programs' },
  { key: 'groups', label: 'Groups' },
  { key: 'created', label: 'Created' },
  { key: 'updated', label: 'Updated' },
]
const BOARD_ALL_COLUMNS = BOARD_COLUMN_OPTIONS.map((option) => option.key)
const BOARD_DEFAULT_COLUMNS: BoardColumn[] = [
  'name',
  'markers',
  'scope',
  'owners',
  'type',
  'updated',
]
const SCOPES: readonly BoardVisibility[] = ['private', 'restricted', 'public']
// Least to most visible, as the server's `sort=visibility` ladder (epic #1975 §10).
const LEVEL_ORDER: readonly AccessLevel[] = ['private', 'hidden', 'restricted', 'public']
// Privilege ladder for the Type column — a Board led by several roles reads
// as the strongest owner's kind.
const ROLE_ORDER: readonly Role[] = ['student', 'staff', 'instructor', 'admin']
const ROLE_LABELS: Record<Role, string> = {
  student: 'Student',
  staff: 'Staff',
  instructor: 'Instructor',
  admin: 'Admin',
}
const SHOW_LABELS: Record<Show, string> = {
  shared: 'Public & Shared',
  instructor: 'Instructor Boards',
}

export interface AllBoardsDialogProps {
  open: boolean
  onClose: () => void
  boards: ApiBoardSummary[]
  /** All visible Markers. A Board matches Favourites if it holds a favourite one, as in the
   *  page's Board row (docs/markers-and-boards.md). */
  recent: ApiMarker[]
  loading: boolean
  error: string | null
  currentUser: User | null
  onOpenBoard: (boardId: number) => void
  /** True for a Board listed only through the admin view-all opt-in (#1985). */
  boardIsElevated?: (board: ApiBoardSummary) => boolean
  /** Name lookups for the table's Programs/Groups columns (restricted scope ids).
      Students and staff cannot read the group directory, so callers may pass
      minimal `{id, name}` pairs (e.g. from the viewer's own memberships). */
  programs?: Program[]
  groups?: Pick<Group, 'id' | 'name'>[]
}

/**
 * All Boards discovery (#1978): the page's filter bar, Category/Collection
 * style Board cards and a Cards/Table toggle whose table mirrors My Markers
 * (sortable, column chooser, paging). Discovery is UX scoping only — the
 * backend decides which Boards are listed.
 */
export default function AllBoardsDialog({
  open,
  onClose,
  boards,
  recent,
  loading,
  error,
  currentUser,
  onOpenBoard,
  boardIsElevated,
  programs = [],
  groups = [],
}: AllBoardsDialogProps) {
  const [view, setView] = useState<'cards' | 'table'>('cards')
  const [query, setQuery] = useState('')
  const [scopes, setScopes] = useState<BoardVisibility[]>([])
  // Hidden is its own filter, as on the page (#1982): filters read the stored
  // `visibility` + `hidden`, never the derived level (docs/product-decisions.md).
  const [hidden, setHidden] = useState<boolean | null>(null)
  const [owner, setOwner] = useState('any')
  const [favourites, setFavourites] = useState(false)
  const [show, setShow] = useState<Show[]>([])
  const [sortColumn, setSortColumn] = useState<BoardColumn>('name')
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  // The page belongs to one set of filters; any filter change starts at page 1.
  const [paging, setPaging] = useState({ filters: '', page: 0 })
  const [rowsPerPage, setRowsPerPage] = useRowsPerPagePreference('all-boards')
  const [columnDialogOpen, setColumnDialogOpen] = useState(false)
  const { visibleColumns, toggleColumn, columnOrder, orderedVisibleColumns, setColumnOrder } =
    useTableColumnPreferences<BoardColumn>({
      tableKey: 'all-boards',
      allColumns: BOARD_ALL_COLUMNS,
      defaultVisibleColumns: BOARD_DEFAULT_COLUMNS,
    })
  const orderedColumnOptions = useMemo(() => {
    const byKey = new Map(BOARD_COLUMN_OPTIONS.map((option) => [option.key, option]))
    return columnOrder
      .map((key) => byKey.get(key))
      .filter((option): option is ColumnVisibilityOption<BoardColumn> => option != null)
  }, [columnOrder])

  const isShared = (row: ApiBoardSummary) =>
    (!ownsBoard(row, currentUser) || !row.permissions.can_edit) &&
    (row.visibility !== 'private' || ownsBoard(row, currentUser))
  const isInstructor = (row: ApiBoardSummary) =>
    row.owner_program_id != null ||
    row.owners.some((o) => o.role === 'admin' || o.role === 'instructor')
  const ownerKey = (o: ApiBoardSummary['owners'][number]) =>
    o.user_id != null ? `user:${o.user_id}` : `program:${o.program_id}`
  const ownerOptions = Array.from(
    new Map(boards.flatMap((row) => row.owners).map((o) => [ownerKey(o), o.name])).entries(),
  ).map(([value, label]) => ({ value, label }))
  const programNames = useMemo(() => new Map(programs.map((p) => [p.id, p.name])), [programs])
  const groupNames = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const scopeNames = (ids: number[], names: Map<number, string>) =>
    ids.map((id) => names.get(id) ?? `#${id}`).join(', ')
  /** The Type column's single label: the strongest user-owner role, or
   *  Program/'—' for program-owned and orphaned Boards. */
  const boardTypeText = (row: ApiBoardSummary) => {
    const roles = new Set(row.owners.flatMap((owner) => (owner.role ? [owner.role] : [])))
    const top = ROLE_ORDER.filter((role) => roles.has(role)).pop()
    if (top) return ROLE_LABELS[top]
    return row.owner_program_id != null || row.owners.some((owner) => owner.program_id != null)
      ? 'Program'
      : '—'
  }

  const needle = query.trim().toLocaleLowerCase()
  const filtered =
    !!needle ||
    scopes.length > 0 ||
    hidden != null ||
    owner !== 'any' ||
    favourites ||
    show.length > 0
  const filterKey = JSON.stringify([needle, scopes, hidden, owner, favourites, show])
  const page = paging.filters === filterKey ? paging.page : 0
  const setPage = (next: number) => setPaging({ filters: filterKey, page: next })
  const matches = boards.filter(
    (row) =>
      (!show.length ||
        show.some((filter) => (filter === 'shared' ? isShared(row) : isInstructor(row)))) &&
      (!needle || `${row.name} ${row.description ?? ''}`.toLocaleLowerCase().includes(needle)) &&
      (!scopes.length || scopes.includes(row.visibility)) &&
      (hidden == null || row.hidden === hidden) &&
      (owner === 'any' ||
        (owner === 'mine'
          ? ownsBoard(row, currentUser)
          : row.owners.some((o) => ownerKey(o) === owner))) &&
      (!favourites || recent.some((item) => item.favourite && markerOnBoard(item, row.id))),
  )
  const clearFilters = () => {
    setQuery('')
    setScopes([])
    setHidden(null)
    setOwner('any')
    setFavourites(false)
    setShow([])
    setPage(0)
  }
  const openBoard = (row: ApiBoardSummary) => {
    onClose()
    onOpenBoard(row.id)
  }

  const sortValue = (row: ApiBoardSummary, column: BoardColumn) => {
    switch (column) {
      case 'name':
        return row.name.toLocaleLowerCase()
      case 'markers':
        return row.marker_count
      case 'scope':
        // Sorts by the derived level the Scope cue shows, so Hidden Boards
        // don't sort as Public.
        return LEVEL_ORDER.indexOf(
          deriveAccessLevel({
            visibility: row.visibility,
            hidden: row.hidden,
            accessLevel: row.access_level,
          }),
        )
      case 'owners':
        return (boardOwnersText(row) ?? '').toLocaleLowerCase()
      case 'type':
        return boardTypeText(row).toLocaleLowerCase()
      case 'description':
        return (row.description ?? '').toLocaleLowerCase()
      case 'programs':
        return scopeNames(row.program_ids, programNames).toLocaleLowerCase()
      case 'groups':
        return scopeNames(row.group_ids, groupNames).toLocaleLowerCase()
      case 'created':
        return row.created_at
      case 'updated':
        return row.updated_at
    }
  }
  const sorted = [...matches].sort((a, b) => {
    const av = sortValue(a, sortColumn)
    const bv = sortValue(b, sortColumn)
    const cmp =
      typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv))
    return (sortDirection === 'asc' ? cmp : -cmp) || a.id - b.id
  })
  const maxPage = Math.max(0, Math.ceil(sorted.length / rowsPerPage) - 1)
  const currentPage = Math.min(page, maxPage)
  const pageRows = sorted.slice(currentPage * rowsPerPage, (currentPage + 1) * rowsPerPage)
  const sortBy = (column: BoardColumn) => {
    if (sortColumn === column) setSortDirection((dir) => (dir === 'asc' ? 'desc' : 'asc'))
    else {
      setSortColumn(column)
      setSortDirection('asc')
    }
    setPage(0)
  }
  const dateCell = (value: string) => (
    <TableCell>
      <span title={new Date(value).toLocaleString()}>{formatRelativeTime(value)}</span>
    </TableCell>
  )

  const clearButton = (
    <Button size="small" sx={{ whiteSpace: 'nowrap' }} onClick={clearFilters}>
      Clear filters
    </Button>
  )

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        fullWidth
        maxWidth="lg"
        aria-labelledby="all-boards-title"
      >
        <DialogTitle
          // An explicit id stops DialogTitle adopting `aria-labelledby`, so the
          // span below — not the toggle's text — names the dialog.
          id="all-boards-title-row"
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}
        >
          <span id="all-boards-title">All Boards</span>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            aria-label="All Boards view"
            sx={[
              ...(Array.isArray(graphToggleSx) ? graphToggleSx : [graphToggleSx]),
              {
                '& .MuiToggleButton-root': {
                  gap: 0.75,
                  px: 1.25,
                  py: '3px',
                  textTransform: 'none',
                },
                '& .MuiToggleButton-root.Mui-selected': {
                  color: (t) =>
                    t.palette.mode === 'light' ? t.palette.primary.dark : t.palette.primary.light,
                },
              },
            ]}
            onChange={(_, value: 'cards' | 'table' | null) => {
              if (value) setView(value)
            }}
          >
            <ToggleButton value="cards" aria-label="Cards view">
              <ViewModule fontSize="small" /> Cards
            </ToggleButton>
            <ToggleButton value="table" aria-label="Table view">
              <TableRows fontSize="small" /> Table
            </ToggleButton>
          </ToggleButtonGroup>
        </DialogTitle>
        <Box sx={{ px: 3 }}>
          <FilterBar
            ariaLabel="Filter All Boards"
            // The extra Show: filters don't fit one row in the dialog.
            wrap
            actions={
              // Kept in every view so the bar's height doesn't jump (BoardsPage convention).
              <Button
                size="small"
                startIcon={<ViewColumn fontSize="small" />}
                aria-hidden={view !== 'table'}
                tabIndex={view === 'table' ? undefined : -1}
                // nowrap: the wrapping filters would otherwise squeeze it onto two lines.
                sx={{ whiteSpace: 'nowrap', ...(view !== 'table' && { visibility: 'hidden' }) }}
                onClick={() => setColumnDialogOpen(true)}
              >
                Choose columns
              </Button>
            }
            summary={
              filtered ? (
                // Clear filters sits right after the chips it clears; the wrapped
                // filter row is too wide to keep it beside the controls.
                <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
                  {query && (
                    <Chip size="small" label={`Title: ${query}`} onDelete={() => setQuery('')} />
                  )}
                  {scopes.map((scope) => (
                    <Chip
                      key={scope}
                      size="small"
                      label={scope[0].toUpperCase() + scope.slice(1)}
                      onDelete={() => setScopes(scopes.filter((s) => s !== scope))}
                    />
                  ))}
                  {hidden != null && (
                    <Chip
                      size="small"
                      label={hidden ? 'Hidden only' : 'Shown only'}
                      onDelete={() => setHidden(null)}
                    />
                  )}
                  {owner !== 'any' && (
                    <Chip
                      size="small"
                      label={
                        owner === 'mine'
                          ? 'Mine'
                          : ownerOptions.find((o) => o.value === owner)?.label
                      }
                      onDelete={() => setOwner('any')}
                    />
                  )}
                  {favourites && (
                    <Chip size="small" label="Favourites" onDelete={() => setFavourites(false)} />
                  )}
                  {show.map((value) => (
                    <Chip
                      key={value}
                      size="small"
                      label={SHOW_LABELS[value]}
                      onDelete={() => setShow(show.filter((s) => s !== value))}
                    />
                  ))}
                  {clearButton}
                </Stack>
              ) : undefined
            }
          >
            <FilterPopoverButton
              label="Title"
              activeCount={query ? 1 : 0}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterTextPanel
                value={query}
                onChange={setQuery}
                placeholder="Filter by title or description"
                ariaLabel="Filter All Boards by title"
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Scope"
              activeCount={scopes.length}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterOptionPanel
                options={SCOPES.map((value) => ({
                  value,
                  label: value[0].toUpperCase() + value.slice(1),
                }))}
                selectedValues={scopes}
                onChange={(values) => setScopes(values as BoardVisibility[])}
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Hidden"
              activeCount={hidden != null ? 1 : 0}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterOptionPanel
                multiple={false}
                options={[
                  { value: 'hidden', label: 'Hidden only' },
                  { value: 'shown', label: 'Shown only' },
                ]}
                selectedValues={hidden == null ? [] : [hidden ? 'hidden' : 'shown']}
                onChange={(values) =>
                  setHidden(values[0] === 'hidden' ? true : values[0] === 'shown' ? false : null)
                }
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Owner"
              activeCount={owner === 'any' ? 0 : 1}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterOptionPanel
                multiple={false}
                options={[
                  { value: 'any', label: 'Anyone' },
                  { value: 'mine', label: 'Mine' },
                  ...ownerOptions,
                ]}
                selectedValues={[owner]}
                onChange={(values) => setOwner(values[0] ?? 'any')}
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Favourite"
              activeCount={favourites ? 1 : 0}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterOptionPanel
                multiple={false}
                options={[{ value: 'favourite', label: 'Favourites only' }]}
                selectedValues={favourites ? ['favourite'] : []}
                onChange={(values) => setFavourites(values.length > 0)}
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Show"
              activeCount={show.length}
              disablePortal
              sx={{ color: 'text.primary' }}
            >
              <FilterOptionPanel
                options={(['shared', 'instructor'] as const).map((value) => ({
                  value,
                  label: SHOW_LABELS[value],
                }))}
                selectedValues={show}
                onChange={(values) => setShow(values as Show[])}
              />
            </FilterPopoverButton>
          </FilterBar>
        </Box>
        <DialogContent sx={{ pt: 2 }}>
          {loading ? (
            <CircularProgress aria-label="Loading all Boards" size={24} />
          ) : error ? (
            <Alert severity="error">{error}</Alert>
          ) : !sorted.length ? (
            <Typography color="text.secondary">
              {filtered ? 'No matching Boards.' : 'No Boards available.'}
            </Typography>
          ) : view === 'cards' ? (
            // The same compact BoardCards as the page row, at 300px (#1978).
            <Box data-testid="all-boards-grid" sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
              {matches.map((row) => (
                <Box key={row.id} sx={{ width: 300, maxWidth: '100%' }}>
                  <BoardCard
                    board={row}
                    currentUser={currentUser}
                    onOpen={openBoard}
                    adminAccess={boardIsElevated?.(row)}
                  />
                </Box>
              ))}
            </Box>
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" aria-label="All Boards">
                <TableHead
                  sx={{
                    '& .MuiTableCell-head': { bgcolor: (t) => filterSurfaceBg(t), fontWeight: 600 },
                  }}
                >
                  <TableRow>
                    {orderedVisibleColumns.map((column) => (
                      <TableCell
                        key={column}
                        sortDirection={sortColumn === column ? sortDirection : false}
                      >
                        <TableSortLabel
                          active={sortColumn === column}
                          direction={sortColumn === column ? sortDirection : 'asc'}
                          onClick={() => sortBy(column)}
                        >
                          {BOARD_COLUMN_OPTIONS.find((option) => option.key === column)?.label}
                        </TableSortLabel>
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((row) => {
                    const cells: Record<BoardColumn, ReactNode> = {
                      name: <TableCell sx={{ overflowWrap: 'anywhere' }}>{row.name}</TableCell>,
                      markers: <TableCell>{row.marker_count}</TableCell>,
                      scope: (
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                            <AccessCue
                              variant="icon"
                              visibility={row.visibility}
                              hidden={row.hidden}
                              accessLevel={row.access_level}
                              viewer={currentUser}
                              owned={row.owners.some((o) => o.user_id === currentUser?.id)}
                            />
                            {
                              ACCESS_LEVEL_LABELS[
                                deriveAccessLevel({
                                  visibility: row.visibility,
                                  hidden: row.hidden,
                                  accessLevel: row.access_level,
                                })
                              ]
                            }
                          </Box>
                        </TableCell>
                      ),
                      owners: (
                        <TableCell>
                          {boardOwners(row).length ? (
                            <OwnerNames owners={boardOwners(row)} />
                          ) : (
                            'No owner'
                          )}
                        </TableCell>
                      ),
                      type: <TableCell>{boardTypeText(row)}</TableCell>,
                      description: (
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          {row.description ?? '—'}
                        </TableCell>
                      ),
                      programs: (
                        <TableCell>{scopeNames(row.program_ids, programNames) || '—'}</TableCell>
                      ),
                      groups: <TableCell>{scopeNames(row.group_ids, groupNames) || '—'}</TableCell>,
                      created: dateCell(row.created_at),
                      updated: dateCell(row.updated_at),
                    }
                    return (
                      // Plain-text name cell with row click (product-decisions), so the row
                      // still opens the Board when the Name column is hidden.
                      <TableRow
                        key={row.id}
                        hover
                        tabIndex={0}
                        aria-label={`Open Board: ${row.name}`}
                        sx={{
                          cursor: 'pointer',
                          // MUI's TableRow sets outline: 0, so draw the keyboard focus ring.
                          '&:focus-visible': {
                            outline: '2px solid',
                            outlineColor: 'primary.main',
                            outlineOffset: '-2px',
                          },
                        }}
                        onClick={() => openBoard(row)}
                        onKeyDown={(event) => {
                          if (
                            event.target === event.currentTarget &&
                            (event.key === 'Enter' || event.key === ' ')
                          ) {
                            event.preventDefault()
                            openBoard(row)
                          }
                        }}
                      >
                        {orderedVisibleColumns.map((column) => (
                          <Fragment key={column}>{cells[column]}</Fragment>
                        ))}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
              <TablePagination
                component="div"
                count={sorted.length}
                page={currentPage}
                rowsPerPage={rowsPerPage}
                rowsPerPageOptions={[...ROWS_PER_PAGE_OPTIONS]}
                onPageChange={(_, next) => setPage(next)}
                onRowsPerPageChange={(event) => {
                  setRowsPerPage(parseInt(event.target.value, 10))
                  setPage(0)
                }}
              />
            </TableContainer>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
      <ColumnVisibilityDialog
        open={columnDialogOpen}
        title="Choose columns"
        columns={orderedColumnOptions}
        visibleColumns={visibleColumns}
        onClose={() => setColumnDialogOpen(false)}
        onToggleColumn={toggleColumn}
        onReorderColumns={setColumnOrder}
      />
    </>
  )
}
