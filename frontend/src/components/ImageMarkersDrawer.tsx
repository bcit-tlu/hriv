import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { alpha, useTheme } from '@mui/material/styles'
import type { PopoverActions } from '@mui/material/Popover'
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  Collapse,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Paper,
  Slide,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  Close,
  Room,
  Edit,
  Delete,
  DragIndicator,
  ExpandLess,
  ExpandMore,
  MoreVert,
  Star,
  StarBorder,
  Visibility,
  VisibilityOff,
  Label,
  LabelOff,
  PushPin,
  PushPinOutlined,
} from '@mui/icons-material'
import { DragDropProvider } from '@dnd-kit/react'
import type { DragEndEvent } from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import type { ApiBoardSummary, ApiMarker, User } from '../types'
import { markerBoardIds, markerOnBoard } from '../boardUtils'
import { buildDrawerGroups } from '../markerDrawerGroups'
import type { DrawerGroup } from '../markerDrawerGroups'
import {
  favouriteActiveFill,
  favouriteActiveStateFill,
  getMarkerSourceColor,
  markerAccentColor,
} from '../theme'
import { useBoardDndSensors } from './boardDndUtils'
import { resolveReorderedKeys } from './columnVisibilityUtils'
import { farHalfReorderCollision } from './sortableTileGridUtils'
import type { MarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'
import { markerBadgeDotSx } from './markerPanelStyles'

interface TriggerProps {
  open: boolean
  pinned?: boolean
  count: number
  /** Amber attention dot — a saved Marker waits unseen in the list. */
  badged?: boolean
  /** Red attention dot — a pin hidden beyond its defaults or a label off.
   *  Amber wins (#2068). */
  hiddenActive?: boolean
  /** Marker-blue attention dot — Starred only is on and nothing redder
   *  applies. Only ever badges the closed drawer (#2068). */
  starredOnly?: boolean
  disabled?: boolean
  drawerId: string
  onOpenChange: (open: boolean) => void
  triggerRef: RefObject<HTMLButtonElement | null>
  tooltipContainer?: HTMLElement | null
}
export function ImageMarkersTrigger({
  open,
  pinned = false,
  count,
  badged = false,
  hiddenActive = false,
  starredOnly = false,
  disabled,
  drawerId,
  onOpenChange,
  triggerRef,
  tooltipContainer,
}: TriggerProps) {
  return (
    <Tooltip
      title="Markers"
      slotProps={{
        popper: tooltipContainer ? { container: tooltipContainer } : { disablePortal: true },
      }}
    >
      <span>
        <IconButton
          ref={triggerRef}
          data-hriv-canvas-ui
          aria-label={`Markers (${count}${badged ? ', new marker' : ''}${hiddenActive ? ', some markers or labels hidden' : ''}${starredOnly && !open ? ', showing starred markers only' : ''})`}
          aria-expanded={open}
          aria-controls={drawerId}
          disabled={disabled}
          onClick={pinned ? undefined : () => onOpenChange(!open)}
          aria-disabled={pinned || undefined}
          tabIndex={pinned ? -1 : undefined}
          sx={{
            width: 48,
            height: 48,
            borderRadius: 0,
            pointerEvents: pinned ? 'none' : undefined,
            bgcolor: (theme) => alpha(theme.palette.common.black, 1 / 3),
            color: 'common.white',
            '&:hover': { bgcolor: (theme) => alpha(theme.palette.common.black, 7 / 15) },
          }}
        >
          <Badge
            variant="dot"
            color={badged ? 'warning' : hiddenActive ? 'primary' : 'default'}
            overlap="circular"
            invisible={!badged && !hiddenActive && !(starredOnly && !open)}
            sx={[
              markerBadgeDotSx,
              // Marker blue when Starred only is the only cue — MUI Badge
              // colours can't express it (#2068).
              !badged && !hiddenActive && starredOnly && !open
                ? { '& .MuiBadge-dot': { bgcolor: (theme) => markerAccentColor(theme) } }
                : {},
            ]}
          >
            <Room />
          </Badge>
        </IconButton>
      </span>
    </Tooltip>
  )
}

export interface ImageMarkersListProps {
  items: ApiMarker[]
  /** Unfiltered image markers (defaults to `items`). Under Starred only the
   *  caller pre-filters `items`, but the Public & Shared header toggle still
   *  needs the full set so a shared Board whose markers are all unstarred is
   *  neither dropped from the pressed state nor the write (#2067). */
  allItems?: ApiMarker[]
  /** Boards used to group the rows; `undefined` while the list is loading. */
  boards?: ApiBoardSummary[]
  /** Viewer identity used to split owned/instructor Boards from shared Boards. */
  currentUser?: User | null
  drawerId: string
  prefs: MarkerVisibilityPrefs
  selectedId?: number | null
  focusId?: number | null
  error?: string | null
  onSelect: (item: ApiMarker) => void
  onEdit: (item: ApiMarker) => void
  onDelete?: (item: ApiMarker) => void
  /** Opens the Board dialog for a group heading (same as the Boards page tile). */
  onOpenBoard?: (boardId: number) => void
  /** Commits a drawer reorder (#2040): receives the image's editable Markers
   *  in their new order after a drop — the caller persists and reloads.
   *  When absent, no drag handles render. */
  onReorder?: (ordered: ApiMarker[]) => void
  /** Starred-only filter state (#2067) — owned by the caller, which also
   *  pre-filters `items`. The toggle renders only when a callback is given
   *  AND `starredCount` (unfiltered starred total) is above zero. */
  starredOnly?: boolean
  onStarredOnlyChange?: (value: boolean) => void
  starredCount?: number
  draftTitle?: string
  /** Actual visibility of the host panel — false while the panel is closed
   *  (CSS-hidden but still mounted) so the focus/scroll effect can't focus
   *  an invisible row and scroll the page toward it. Default true keeps
   *  non-panel embeds (stories) behaving as before. */
  open?: boolean
  /** OSD full-page presenter mode — larger row text, headings, icons and
   *  padding for back-of-lab legibility (operator ruling 2026-12-09). */
  fullPage?: boolean
}

interface Props extends ImageMarkersListProps {
  embedded?: boolean
  open: boolean
  /** Extra bottom padding (px) inside the scroll area — the full-page
   *  playback bar passes its height while it overlays the drawer so the
   *  last rows stay reachable. */
  bottomInset?: number
  pinned: boolean
  onPinnedChange: (pinned: boolean) => void
  onOpenChange: (open: boolean) => void
  triggerRef: RefObject<HTMLButtonElement | null>
}

/** Sortable-id/key helpers — the same Marker can appear under several Board
 *  groups, so row ids carry the group key to stay unique (#2040). */
const drawerRowKey = (groupKey: string, item: ApiMarker) => `${groupKey}:item:${item.id}`
const drawerRowMarkerId = (key: string) => Number(key.split(':item:')[1])
const drawerRowType = (groupKey: string, item: ApiMarker) =>
  `drawer-marker:${groupKey}:${item.source ?? 'none'}`

interface MarkerRowProps {
  item: ApiMarker
  selected: boolean
  hiddenLabel: boolean
  /** Red ⋮ dot — this row's ⋮-written visibility differs from at least
   *  one sibling in the rendered group (#2068). */
  differsBadge?: boolean
  fullPage?: boolean
  onSelect: (item: ApiMarker) => void
  onOptions: (item: ApiMarker, anchor: HTMLElement) => void
}

/** Shared drawer row body — the sortable variant adds a left drag handle
 *  (same grip affordance as the Choose-columns/Boards reorder handles). */
function MarkerRowBody({
  item,
  selected,
  hiddenLabel,
  differsBadge = false,
  fullPage = false,
  sortable,
  rowRef,
  handleRef,
  isDragSource,
  onSelect,
  onOptions,
}: MarkerRowProps & {
  sortable: boolean
  rowRef?: (node: HTMLElement | null) => void
  handleRef?: (node: HTMLElement | null) => void
  isDragSource?: boolean
}) {
  return (
    <ListItem
      ref={rowRef}
      disablePadding
      sx={{
        position: 'relative',
        '&:hover': { bgcolor: 'action.hover' },
        ...(selected && { bgcolor: 'action.selected' }),
        opacity: isDragSource ? 0.5 : 1,
        outline: isDragSource ? '3px solid' : undefined,
        outlineColor: 'primary.main',
      }}
    >
      {sortable && (
        <Box sx={{ position: 'absolute', left: 4, display: 'flex', zIndex: 1 }}>
          <IconButton
            ref={handleRef}
            size={fullPage ? 'medium' : 'small'}
            aria-label={`Reorder ${item.title}`}
            sx={{ touchAction: 'none', cursor: 'grab' }}
          >
            <DragIndicator fontSize={fullPage ? 'medium' : 'small'} />
          </IconButton>
        </Box>
      )}
      <ListItemButton
        data-marker-row={item.id}
        onClick={() => onSelect(item)}
        aria-label={`View Marker: ${item.title}${hiddenLabel ? ' (marker hidden)' : ''}`}
        aria-pressed={selected}
        sx={{
          minWidth: 0,
          width: '100%',
          pl: sortable ? 5 : 2,
          pr: item.favourite ? 9 : 5,
          py: fullPage ? 1 : 0.5,
          '&:hover': { bgcolor: 'transparent' },
        }}
      >
        <ListItemText
          primary={item.title}
          slotProps={{
            primary: {
              noWrap: true,
              variant: fullPage ? 'body1' : 'caption',
              title: item.title,
              color: hiddenLabel ? 'text.disabled' : undefined,
              sx: hiddenLabel
                ? {
                    color: (theme) =>
                      theme.palette.mode === 'light'
                        ? theme.palette.text.secondary
                        : theme.palette.text.disabled,
                  }
                : undefined,
            },
          }}
        />
      </ListItemButton>
      <Box sx={{ position: 'absolute', right: 8, display: 'flex', alignItems: 'center' }}>
        {item.favourite === true && (
          <Star
            titleAccess="Starred"
            sx={{
              fontSize: fullPage ? 20 : 16,
              color: (theme) => markerAccentColor(theme),
              mr: 0.5,
            }}
          />
        )}
        <IconButton
          size={fullPage ? 'medium' : 'small'}
          aria-label={`${item.title} options${differsBadge ? ', visibility differs from its Board' : ''}`}
          aria-haspopup="menu"
          onClick={(event) => onOptions(item, event.currentTarget)}
        >
          <Badge
            variant="dot"
            color="primary"
            overlap="circular"
            invisible={!differsBadge}
            sx={markerBadgeDotSx}
          >
            <MoreVert fontSize={fullPage ? 'medium' : 'small'} />
          </Badge>
        </IconButton>
      </Box>
    </ListItem>
  )
}

function SortableMarkerRow({
  group,
  item,
  index,
  ...props
}: MarkerRowProps & { group: DrawerGroup; index: number }) {
  // Type + group are scoped to (Board group, marker source) so reflow and
  // drops stay inside the row's own segment — matching the committed order,
  // which the server re-sorts by source rank before image_sort_order.
  const type = drawerRowType(group.key, item)
  const { ref, handleRef, isDragSource } = useSortable({
    id: drawerRowKey(group.key, item),
    index,
    type,
    accept: type,
    group: `drawer:${type}`,
    collisionDetector: farHalfReorderCollision,
  })
  return (
    <MarkerRowBody
      {...props}
      item={item}
      sortable
      rowRef={ref}
      handleRef={handleRef}
      isDragSource={isDragSource}
    />
  )
}
export default function ImageMarkersDrawer({
  embedded = false,
  bottomInset = 0,
  fullPage = false,
  items,
  allItems = items,
  boards,
  currentUser = null,
  open,
  pinned,
  onPinnedChange,
  onOpenChange,
  triggerRef,
  drawerId,
  prefs,
  selectedId,
  focusId,
  error,
  onSelect,
  onEdit,
  onDelete,
  onOpenBoard,
  onReorder,
  starredOnly = false,
  onStarredOnlyChange,
  starredCount = 0,
  draftTitle,
}: Props) {
  const theme = useTheme()
  // Full-page presenter scale: body1 rows (the Image Info drawer's
  // description baseline), subtitle1 group headings, medium controls and
  // 20px pins/stars (operator ruling 2026-12-09).
  const rowTextVariant = fullPage ? 'body1' : 'caption'
  const headingVariant = fullPage ? 'subtitle1' : 'body2'
  const controlSize = fullPage ? 'medium' : 'small'
  const glyphSize = fullPage ? 'medium' : 'small'
  const pinSize = fullPage ? 20 : 16
  const [menu, setMenu] = useState<{
    anchor: HTMLElement
    item: ApiMarker
  } | null>(null)
  const {
    prominent: prominentGroups,
    shared: sharedGroups,
    other: otherGroup,
    sharedBoards,
  } = buildDrawerGroups(items, boards, currentUser)
  const sharedRows = [
    ...new Map(sharedGroups.flatMap((group) => group.rows).map((row) => [row.id, row])).values(),
  ]
  // The Public & Shared header toggle covers every shared Board with at
  // least one Marker in the unfiltered `allItems` — a Board whose markers
  // are all filtered out (Starred only) still reads and writes (#2067),
  // while a Board with no Markers on this image counts for neither.
  const sharedAllBoardIds = sharedBoards
    .filter((board) => allItems.some((item) => markerOnBoard(item, board.id)))
    .map((board) => board.id)
  const groups: DrawerGroup[] = [
    ...(draftTitle !== undefined
      ? [{ key: 'unsaved', title: 'Unsaved', boardId: null, rows: [], draft: true }]
      : []),
    ...prominentGroups,
  ]
  const [sharedOpen, setSharedOpen] = useState(false)
  const focusIsShared =
    focusId != null && sharedGroups.some((group) => group.rows.some((row) => row.id === focusId))
  const boardsLoading = boards === undefined && items.length > 0
  const sensors = useBoardDndSensors()
  // Marker reorder (#2040): a drop resolves the new order of the dragged
  // (group, source) segment, merges it back into the image's editable
  // order at the same positions, and hands it to the caller to persist.
  const dragEnd = (event: DragEndEvent) => {
    const { source } = event.operation
    if (event.canceled || !source || !onReorder) return
    const type = String(source.type ?? '')
    const allGroups = [...groups, ...sharedGroups, ...(otherGroup ? [otherGroup] : [])]
    const group = allGroups.find((candidate) => type.startsWith(`drawer-marker:${candidate.key}:`))
    if (!group) return
    const item = items.find((row) => row.id === drawerRowMarkerId(String(source.id)))
    if (!item) return
    const segment = group.rows.filter(
      (row) => row.permissions.can_edit && row.source === item.source,
    )
    const reordered = resolveReorderedKeys(
      segment.map((row) => drawerRowKey(group.key, row)),
      event,
    )
    if (!reordered) return
    const byId = new Map(segment.map((row) => [row.id, row]))
    const orderedRows = reordered.map((key) => byId.get(drawerRowMarkerId(key))!)
    const segmentIds = new Set(segment.map((row) => row.id))
    let cursor = 0
    // The payload covers every row the caller can edit — sorted by the
    // STORED per-image order, not this viewer's source-tier presentation,
    // so untouched markers keep their relative order for their owners.
    const merged = items
      .filter((row) => row.permissions.can_edit)
      .sort((a, b) => a.image_sort_order - b.image_sort_order || a.id - b.id)
      .map((row) => (segmentIds.has(row.id) ? orderedRows[cursor++] : row))
    onReorder(merged)
  }
  const closeRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuActions = useRef<PopoverActions>(null)
  const focusedId = useRef<number | null>(null)
  // Expand Public & Shared when focus lands on a row inside it — render-phase
  // adjustment so the section is mounted before the scroll/focus effect runs.
  // Only consumes the focus while the drawer is open, matching the effect's
  // old `!open` early return.
  const [seenFocusId, setSeenFocusId] = useState<number | null>(null)
  if (focusId == null) {
    if (seenFocusId != null) setSeenFocusId(null)
  } else if (open && focusIsShared && focusId !== seenFocusId) {
    setSeenFocusId(focusId)
    setSharedOpen(true)
  }
  useEffect(() => {
    if (focusId == null) {
      focusedId.current = null
      return
    }
    if (focusedId.current === focusId || !open) return
    const row = drawerRef.current?.querySelector<HTMLButtonElement>(
      `[data-marker-row="${focusId}"]`,
    )
    if (!row) return
    row.focus()
    row.scrollIntoView?.({ block: 'nearest' })
    focusedId.current = focusId
  }, [focusId, items, boards, open, sharedOpen])
  // Labels belong to visible pins only — a hidden pin can never carry one,
  // so counting it would leave a label toggle stuck on "Show" forever.
  const somePinVisible = (rows: ApiMarker[]) =>
    rows.some((item) => prefs.visibilityFor(item).markerVisible)
  const markerToggle = (rows: ApiMarker[], title: string) => {
    const markerAll = rows.every((item) => prefs.visibilityFor(item).markerVisible)
    const markerSome = somePinVisible(rows)
    return (
      <Tooltip title={markerAll ? 'Hide markers' : 'Show markers'}>
        <span>
          <IconButton
            size={controlSize}
            aria-label={`${title} markers`}
            aria-pressed={!markerAll && markerSome ? 'mixed' : markerAll}
            // Off or mixed visibility reads as "something is hidden" (#2068).
            color={markerAll ? 'default' : 'primary'}
            onClick={() => prefs.setItems(rows, 'markerVisible', !markerAll)}
          >
            {markerAll ? (
              <Visibility fontSize={glyphSize} />
            ) : (
              <VisibilityOff fontSize={glyphSize} />
            )}
          </IconButton>
        </span>
      </Tooltip>
    )
  }
  /** Label toggle — a per-Board preference write (#2067). `pressed` reports
   *  the scope's current label state; disabled when no row has a visible pin. */
  const labelToggle = (
    rows: ApiMarker[],
    title: string,
    pressed: boolean | 'mixed',
    onClick: () => void,
  ) => {
    const markerSome = somePinVisible(rows)
    return (
      <Tooltip
        title={
          !markerSome
            ? 'Labels follow marker visibility'
            : pressed === true
              ? 'Hide labels'
              : 'Show labels'
        }
      >
        <span>
          <IconButton
            size={controlSize}
            aria-label={`${title} labels`}
            aria-pressed={markerSome ? pressed : false}
            disabled={!markerSome}
            // Off or mixed labels read as "something is hidden" (#2068); the
            // disabled "labels follow visibility" state keeps its grey.
            color={markerSome && pressed !== true ? 'primary' : 'default'}
            onClick={onClick}
          >
            {markerSome && pressed === true ? (
              <Label fontSize={glyphSize} />
            ) : (
              <LabelOff fontSize={glyphSize} />
            )}
          </IconButton>
        </span>
      </Tooltip>
    )
  }
  /** Label toggle for a Board group — reads/writes that Board's pref. */
  const boardLabelToggle = (group: DrawerGroup) =>
    group.boardId != null &&
    labelToggle(group.rows, group.title, prefs.boardLabelVisible(group.boardId), () =>
      prefs.setBoardLabels(
        [group.boardId as number],
        !prefs.boardLabelVisible(group.boardId as number),
      ),
    )
  /** "Other" group: Board ids its rows carry get a boards write; rows with
   *  no Board ids fall back to their source group default (#2067). */
  const otherLabelToggle = (group: DrawerGroup) => {
    const shown = group.rows.filter((item) => prefs.visibilityFor(item).markerVisible)
    const all = shown.length > 0 && shown.every((item) => prefs.visibilityFor(item).labelVisible)
    const some = shown.some((item) => prefs.visibilityFor(item).labelVisible)
    const next = !all
    return labelToggle(group.rows, group.title, !all && some ? 'mixed' : all, () => {
      const ids = [...new Set(group.rows.flatMap(markerBoardIds))]
      if (ids.length) prefs.setBoardLabels(ids, next)
      for (const item of group.rows)
        if (markerBoardIds(item).length === 0 && item.source != null)
          prefs.setGroup(item.source, 'labelVisible', next)
    })
  }
  const renderGroup = (group: DrawerGroup) => {
    const rows = group.rows
    return (
      <Box
        component="section"
        key={group.key}
        aria-label={group.title}
        data-provenance={group.source}
        sx={{ borderBottom: 1, borderColor: 'divider' }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            px: 1,
            py: 0.5,
            // Header band sits on a paper surface (legacy aside Paper and the
            // embedded ViewerSidePanel Paper alike) — the opposite background
            // token keeps the primary.main heading ≥4.5:1 (ruling 2026-12-09).
            bgcolor: 'background.default',
          }}
        >
          {group.source != null && (
            <Room
              aria-hidden
              sx={{
                fontSize: pinSize,
                flexShrink: 0,
                mr: 0.5,
                color: getMarkerSourceColor(theme.palette.mode, group.source, 'surface'),
              }}
            />
          )}
          {group.boardId != null && onOpenBoard ? (
            <Button
              onClick={() => onOpenBoard(group.boardId as number)}
              aria-label={`Open Board: ${group.title}`}
              // Brand primary.main in every mode and view — the same red
              // as buttons elsewhere (operator ruling 2026-12-09). The
              // focus ripple would tint the band under the red text, so
              // focus-visible gets an outline instead.
              disableFocusRipple
              sx={{
                p: 0.5,
                minWidth: 0,
                flex: 1,
                textTransform: 'none',
                justifyContent: 'flex-start',
                '&.Mui-focusVisible': {
                  outline: '2px solid',
                  outlineColor: 'primary.main',
                  outlineOffset: -2,
                },
              }}
            >
              <Typography
                component="h3"
                variant={headingVariant}
                noWrap
                title={group.title}
                sx={fullPage ? { fontWeight: 500 } : undefined}
              >
                {group.title}
              </Typography>
            </Button>
          ) : (
            <Typography
              component="h3"
              variant={headingVariant}
              noWrap
              title={group.title}
              sx={{ flex: 1, minWidth: 0, px: 0.5, ...(fullPage ? { fontWeight: 500 } : {}) }}
            >
              {group.title}
            </Typography>
          )}
          {rows.length > 0 && (
            <>
              {markerToggle(rows, group.title)}
              {group.boardId != null
                ? boardLabelToggle(group)
                : group.key === 'other'
                  ? otherLabelToggle(group)
                  : null}
            </>
          )}
        </Box>
        <List dense disablePadding>
          {group.draft && (
            <ListItem>
              <ListItemText
                primary={draftTitle || 'New Marker'}
                slotProps={{ primary: { noWrap: true, variant: rowTextVariant } }}
              />
            </ListItem>
          )}
          {(() => {
            // Sortable index = position within the (group, marker source)
            // segment of editable rows — the same slice the commit resolves.
            const indexById = new Map<number, number>()
            const segmentCounts = new Map<string, number>()
            for (const row of rows) {
              if (!row.permissions.can_edit) continue
              const segment = String(row.source ?? 'none')
              indexById.set(row.id, segmentCounts.get(segment) ?? 0)
              segmentCounts.set(segment, (segmentCounts.get(segment) ?? 0) + 1)
            }
            return rows.map((item) => {
              const visible = prefs.visibilityFor(item)
              const rowProps = {
                item,
                selected: item.id === selectedId,
                hiddenLabel: !visible.markerVisible,
                // Red ⋮ dot: an individually written visibility that
                // differs from a sibling in this rendered group (#2068).
                differsBadge:
                  prefs.isIndividual(item) &&
                  rows.some(
                    (other) =>
                      other.id !== item.id &&
                      prefs.visibilityFor(other).markerVisible !== visible.markerVisible,
                  ),
                onSelect,
                fullPage,
                onOptions: (marker: ApiMarker, anchor: HTMLElement) =>
                  setMenu({ anchor, item: marker }),
              }
              return onReorder && item.permissions.can_edit ? (
                <SortableMarkerRow
                  key={item.id}
                  group={group}
                  index={indexById.get(item.id) ?? 0}
                  {...rowProps}
                />
              ) : (
                <MarkerRowBody key={item.id} sortable={false} {...rowProps} />
              )
            })
          })()}
        </List>
      </Box>
    )
  }
  // Starred-only filter (#2067) — a Favourites chip in the Search-dialog
  // toggle pattern, visible only when the caller wires the filter up AND
  // the unfiltered list actually contains a starred Marker. The active
  // state is the shared favourite face: grey fill, marker-blue star,
  // text.primary label (#2068).
  const favouriteFill = favouriteActiveFill(theme)
  const favouriteStateFill = favouriteActiveStateFill(theme)
  const starredToggle = onStarredOnlyChange != null && starredCount > 0 && (
    <Tooltip title={starredOnly ? 'Show all markers' : 'Show starred markers only'}>
      <Chip
        size={controlSize}
        icon={starredOnly ? <Star /> : <StarBorder />}
        label="Favourites"
        // The Tooltip would otherwise claim the accessible name.
        aria-label="Favourites"
        variant={starredOnly ? 'filled' : 'outlined'}
        aria-pressed={starredOnly}
        onClick={() => onStarredOnlyChange(!starredOnly)}
        // The active filter carries the marker accent, not the alert red
        // reserved for the hidden-something cues (#2068). `ml: auto` right-
        // aligns it in the legacy drawer header; the embedded compact row
        // uses justifyContent instead.
        sx={{
          px: 1,
          ml: 'auto',
          ...(starredOnly && {
            bgcolor: favouriteFill,
            color: 'text.primary',
            '& .MuiChip-icon': { color: markerAccentColor(theme) },
            // MUI's focus-visible/active backgrounds would wash the fill
            // out under the label (#2068).
            '&:hover': { bgcolor: favouriteStateFill },
            '&.Mui-focusVisible': { bgcolor: favouriteStateFill },
            '&:active': { bgcolor: favouriteStateFill },
          }),
        }}
      />
    </Tooltip>
  )
  const close = () => {
    setMenu(null)
    onOpenChange(false)
    triggerRef.current?.focus()
  }
  useEffect(() => {
    if (!open || pinned || embedded) return
    const onPress = (event: Event) => {
      const target = event.target
      if (
        !(target instanceof Node) ||
        drawerRef.current?.contains(target) ||
        menuRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      )
        return
      setMenu(null)
      onOpenChange(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    const events = ['pointerdown', 'mousedown', 'touchstart', 'click'] as const
    events.forEach((name) => document.addEventListener(name, onPress, true))
    window.addEventListener('keydown', onKey)
    return () => {
      events.forEach((name) => document.removeEventListener(name, onPress, true))
      window.removeEventListener('keydown', onKey)
    }
  }, [open, pinned, embedded, onOpenChange, triggerRef])
  const content = (
    <Paper
      ref={drawerRef}
      component={embedded ? 'div' : 'aside'}
      id={drawerId}
      aria-label={embedded ? undefined : 'Markers'}
      elevation={embedded ? 0 : 8}
      square
      data-hriv-canvas-ui
      data-hriv-markers-surface
      onKeyDown={(e: ReactKeyboardEvent<HTMLElement>) => {
        if (e.key === 'Escape' && !pinned) {
          e.stopPropagation()
          close()
        }
      }}
      sx={{
        position: 'absolute',
        top: 0,
        left: 0,
        bottom: 56,
        zIndex: 30,
        width: 320,
        maxWidth: 'calc(100% - 48px)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        ...(embedded
          ? {
              position: 'relative',
              width: '100%',
              maxWidth: 'none',
              top: 'auto',
              left: 'auto',
              bottom: 'auto',
              height: '100%',
              bgcolor: 'transparent',
              backgroundImage: 'none',
            }
          : {}),
      }}
    >
      {!embedded && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            px: 2,
            py: 1,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          {starredToggle}
          {/* The chip's own `ml: auto` right-aligns it; the cluster keeps
           *  a 1u gap — or carries the auto itself when there's no chip. */}
          <Box sx={{ display: 'flex', ml: starredToggle ? 1 : 'auto' }}>
            <IconButton
              aria-label={pinned ? 'Unpin Markers' : 'Pin Markers'}
              aria-pressed={pinned}
              onClick={() => onPinnedChange(!pinned)}
              sx={{ bgcolor: pinned ? 'action.selected' : undefined }}
            >
              {pinned ? <PushPin /> : <PushPinOutlined />}
            </IconButton>
            {!pinned && (
              <IconButton ref={closeRef} aria-label="Close Markers" onClick={close}>
                <Close />
              </IconButton>
            )}
          </Box>
        </Box>
      )}
      <Box
        data-hriv-drawer-scroll
        sx={{ overflowY: 'auto', minHeight: 0, flex: 1, paddingBottom: `${bottomInset}px` }}
        tabIndex={0}
      >
        {embedded && starredToggle && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              px: 1.5,
              py: 0.75,
              borderBottom: 1,
              borderColor: 'divider',
            }}
          >
            {starredToggle}
          </Box>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {!error && items.length === 0 && draftTitle === undefined && (
          <Typography variant="caption" component="p" sx={{ p: 1.5 }} color="text.secondary">
            No Markers on this image yet. Use Add Marker{' '}
            <Box
              component="img"
              src="/openseadragon-svg-icons/marker_rest.svg"
              alt=""
              aria-hidden
              sx={{ width: 24, height: 24, verticalAlign: 'middle' }}
            />{' '}
            in the image toolbar to save a view.
          </Typography>
        )}
        {boardsLoading && (
          <Typography variant="caption" component="p" sx={{ p: 1.5 }} color="text.secondary">
            Loading Boards…
          </Typography>
        )}
        <DragDropProvider sensors={sensors} onDragEnd={dragEnd}>
          {groups.map(renderGroup)}
          {sharedGroups.length > 0 && (
            <Box
              component="section"
              aria-label="Public & Shared"
              data-provenance="public"
              sx={{ borderBottom: 1, borderColor: 'divider' }}
            >
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  px: 1,
                  py: 0.5,
                  bgcolor: 'background.default',
                }}
              >
                <Room
                  aria-hidden
                  sx={{
                    fontSize: pinSize,
                    flexShrink: 0,
                    mr: 0.5,
                    color: getMarkerSourceColor(theme.palette.mode, 'public', 'surface'),
                  }}
                />
                <Button
                  onClick={() => setSharedOpen((value) => !value)}
                  aria-expanded={sharedOpen}
                  aria-controls={`${drawerId}-shared`}
                  disableFocusRipple
                  sx={{
                    p: 0.5,
                    minWidth: 0,
                    flex: 1,
                    textTransform: 'none',
                    justifyContent: 'flex-start',
                    '&.Mui-focusVisible': {
                      outline: '2px solid',
                      outlineColor: 'primary.main',
                      outlineOffset: -2,
                    },
                  }}
                >
                  {sharedOpen ? (
                    <ExpandLess fontSize={glyphSize} />
                  ) : (
                    <ExpandMore fontSize={glyphSize} />
                  )}
                  <Typography
                    component="h3"
                    variant={headingVariant}
                    noWrap
                    title="Public & Shared"
                    sx={fullPage ? { fontWeight: 500 } : undefined}
                  >
                    Public &amp; Shared
                  </Typography>
                </Button>
                {markerToggle(sharedRows, 'Public & Shared')}
                {labelToggle(
                  sharedRows,
                  'Public & Shared',
                  (() => {
                    const all = sharedAllBoardIds.every((id) => prefs.boardLabelVisible(id))
                    const some = sharedAllBoardIds.some((id) => prefs.boardLabelVisible(id))
                    return !all && some ? 'mixed' : all
                  })(),
                  () =>
                    prefs.setBoardLabels(
                      sharedAllBoardIds,
                      !sharedAllBoardIds.every((id) => prefs.boardLabelVisible(id)),
                    ),
                )}
              </Box>
              <Collapse in={sharedOpen} unmountOnExit id={`${drawerId}-shared`}>
                {sharedGroups.map(renderGroup)}
              </Collapse>
            </Box>
          )}
          {otherGroup && renderGroup(otherGroup)}
        </DragDropProvider>
      </Box>
      <Menu
        action={menuActions}
        slotProps={{
          paper: { ref: menuRef },
          transition: { onEntered: () => menuActions.current?.updatePosition() },
        }}
        data-hriv-canvas-ui
        open={!!menu}
        anchorEl={menu?.anchor}
        onClose={() => setMenu(null)}
        container={() => drawerRef.current?.parentElement ?? null}
      >
        {menu &&
          (() => {
            const visible = prefs.visibilityFor(menu.item)
            const all = visible.markerVisible
            return (
              <MenuItem
                aria-label={`${menu.item.title} marker`}
                role="menuitemcheckbox"
                aria-checked={all}
                onClick={() => {
                  prefs.setItem(menu.item, 'markerVisible', !all)
                  setMenu(null)
                }}
              >
                {all ? (
                  <Visibility fontSize="small" sx={{ mr: 1 }} />
                ) : (
                  <VisibilityOff fontSize="small" sx={{ mr: 1 }} />
                )}
                {all ? 'Hide' : 'Show'} marker
              </MenuItem>
            )
          })()}
        {menu?.item.permissions.can_edit && (
          <MenuItem
            onClick={() => {
              onEdit(menu.item)
              setMenu(null)
            }}
          >
            <Edit fontSize="small" sx={{ mr: 1 }} />
            Edit
          </MenuItem>
        )}
        {menu?.item.permissions.can_delete && (
          <MenuItem
            onClick={() => {
              ;(onDelete ?? onEdit)(menu.item)
              setMenu(null)
            }}
          >
            <Delete fontSize="small" sx={{ mr: 1 }} />
            Delete
          </MenuItem>
        )}
      </Menu>
    </Paper>
  )
  return embedded ? (
    content
  ) : (
    <Slide
      direction="right"
      in={open}
      mountOnEnter
      unmountOnExit
      onEntered={() => {
        const row = drawerRef.current?.querySelector<HTMLElement>(`[data-marker-row="${focusId}"]`)
        if (row && row === row.ownerDocument.activeElement) return
        closeRef.current?.focus()
      }}
    >
      {content}
    </Slide>
  )
}

export function ImageMarkersList(props: ImageMarkersListProps) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  return (
    <ImageMarkersDrawer
      {...props}
      embedded
      open={props.open ?? true}
      pinned
      onPinnedChange={() => {}}
      onOpenChange={() => {}}
      triggerRef={triggerRef}
    />
  )
}
